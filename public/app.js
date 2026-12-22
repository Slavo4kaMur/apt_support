/* Табло ИТ-заявок: клиентская логика без внешних библиотек. */
(() => {
  'use strict';

  const STATUS = {
    new: { label: 'Новая', className: 'new', hint: 'Новые заявки · сначала давно ожидающие' },
    in_progress: { label: 'В работе', className: 'in_progress', hint: 'Заявки в работе · по времени создания' },
    closed: { label: 'Закрыта', className: 'closed', hint: 'Закрытые заявки · последние сверху' },
  };

  const FILTERS = {
    active: {
      hint: 'Активные заявки · сначала необработанные',
      emptyTitle: 'Активных заявок нет',
      emptyText: 'Всё работает штатно. Новые заявки появятся здесь автоматически.',
    },
    new: {
      hint: 'Новые заявки · сначала давно ожидающие',
      emptyTitle: 'Новых заявок нет',
      emptyText: 'Все обращения уже приняты в работу.',
    },
    in_progress: {
      hint: 'Заявки в работе · по времени создания',
      emptyTitle: 'В работе ничего нет',
      emptyText: 'Сейчас специалисты не ведут ни одной заявки.',
    },
    closed: {
      hint: 'Закрытые заявки · последние сверху',
      emptyTitle: 'Закрытых заявок нет',
      emptyText: 'Здесь появятся заявки после завершения работ.',
    },
    all: {
      hint: 'Все заявки · активные сверху',
      emptyTitle: 'Заявок пока нет',
      emptyText: 'Как только поступит первое обращение, оно появится на табло.',
    },
    stats: {
      hint: 'Статистика по исполнителям · рабочее время',
      emptyTitle: 'Статистики пока нет',
      emptyText: 'Когда заявки начнут назначаться и закрываться, здесь появится статистика по людям.',
    },
  };

  const EVENT_LABELS = {
    created: 'Заявка создана',
    taken: 'Взял(а) в работу',
    closed: 'Заявка закрыта',
    reopened: 'Возвращена в работу',
  };

  const ICONS = {
    clock:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    pageTitle: $('pageTitle'),
    pageSubtitle: $('pageSubtitle'),
    clock: $('clock'),
    today: $('today'),
    connection: $('connection'),
    connectionText: $('connectionText'),
    statNew: $('statNew'),
    statProgress: $('statProgress'),
    statActive: $('statActive'),
    statClosed: $('statClosed'),
    statAvg: $('statAvg'),
    tabs: document.querySelector('.tabs'),
    assigneeFilter: $('assigneeFilter'),
    assigneeFilterWrap: $('assigneeFilterWrap'),
    search: $('search'),
    refreshBtn: $('refreshBtn'),
    festiveToggle: $('festiveToggle'),
    soundToggle: $('soundToggle'),
    garlandLights: $('garlandLights'),
    boardGarland: $('boardGarland'),
    boardHint: $('boardHint'),
    lastUpdate: $('lastUpdate'),
    board: $('board'),
    statsView: $('statsView'),
    statsBody: $('statsBody'),
    statsEmpty: $('statsEmpty'),
    empty: $('empty'),
    emptyTitle: $('emptyTitle'),
    emptyText: $('emptyText'),
    remainingCount: $('remainingCount'),
    remainingLabel: $('remainingLabel'),
    dots: $('dots'),
    pageLabel: $('pageLabel'),
    rotateToggle: $('rotateToggle'),
    rotateLabel: $('rotateLabel'),
    progressBar: $('progressBar'),
    modal: $('modal'),
    modalTitle: $('modalTitle'),
    modalSubtitle: $('modalSubtitle'),
    modalBody: $('modalBody'),
    modalClose: $('modalClose'),
    toast: $('toast'),
    adminLoginBtn: $('adminLoginBtn'),
    adminBadge: $('adminBadge'),
    adminBadgeName: $('adminBadgeName'),
    adminLogoutBtn: $('adminLogoutBtn'),
    soundMenu: $('soundMenu'),
    adminSoundSelect: $('adminSoundSelect'),
    adminSoundRefresh: $('adminSoundRefresh'),
    adminSoundApply: $('adminSoundApply'),
    adminSoundHint: $('adminSoundHint'),
    adminCloseSoundSelect: $('adminCloseSoundSelect'),
    adminCloseSoundRefresh: $('adminCloseSoundRefresh'),
    adminCloseSoundApply: $('adminCloseSoundApply'),
    adminCloseSoundHint: $('adminCloseSoundHint'),
    adminSoundFile: $('adminSoundFile'),
    adminSoundUpload: $('adminSoundUpload'),
    loginModal: $('loginModal'),
    loginModalClose: $('loginModalClose'),
    loginForm: $('loginForm'),
    loginMaxId: $('loginMaxId'),
    loginPassword: $('loginPassword'),
    loginError: $('loginError'),
    loginSubmitBtn: $('loginSubmitBtn'),
    loginCancelBtn: $('loginCancelBtn'),
  };

  const state = {
    filter: 'active',
    query: '',
    assigneeFilter: '',
    assigneeOptionsSignature: '',
    tickets: [],
    peopleStats: [],
    total: 0,
    page: 0,
    signature: '',
    renderedContext: '',
    meta: { pageSize: 6, rotateMs: 12000, timezone: 'Europe/Moscow', title: 'ИТ-заявки', subtitle: 'Service Desk' },
    paused: false,
    searchFocused: false,
    modalOpen: false,
    modalId: null,
    admin: null,
    loginModalOpen: false,
    online: null,
    festive: false,
    soundEnabled: true,
    knownTicketIds: null,
    lastEventId: null,
    audioContext: null,
    audioUnlocked: false,
    serverOffset: 0,
    rotateStartedAt: 0,
    refreshTimer: null,
    toastTimer: null,
    toastHideTimer: null,
    detailAbort: null,
  };

  const numberFormat = new Intl.NumberFormat('ru-RU');
  const formatterCache = new Map();

  /* ── Форматирование ──────────────────────────────────────── */

  function safeTimezone() {
    return state.meta.timezone || 'Europe/Moscow';
  }

  function formatter(kind) {
    const timezone = safeTimezone();
    const key = `${kind}|${timezone}`;
    const cached = formatterCache.get(key);
    if (cached) return cached;

    let instance;
    try {
      if (kind === 'clock') {
        instance = new Intl.DateTimeFormat('ru-RU', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23',
        });
      } else if (kind === 'date') {
        instance = new Intl.DateTimeFormat('ru-RU', {
          timeZone: timezone,
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        });
      } else if (kind === 'short') {
        instance = new Intl.DateTimeFormat('ru-RU', {
          timeZone: timezone,
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        });
      } else {
        instance = new Intl.DateTimeFormat('ru-RU', {
          timeZone: timezone,
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        });
      }
    } catch {
      instance = new Intl.DateTimeFormat('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    }

    formatterCache.set(key, instance);
    return instance;
  }

  function formatTime(ms) {
    return formatter('clock').format(new Date(ms));
  }

  function formatDate(ms) {
    return formatter('date').format(new Date(ms));
  }

  function formatShort(ms) {
    return formatter('short').format(new Date(ms));
  }

  function formatFull(ms) {
    return formatter('full').format(new Date(ms));
  }

  function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    if (totalSeconds < 60) return `${totalSeconds} сек`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes < 60) return `${totalMinutes} мин`;
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours < 24) return minutes > 0 ? `${hours} ч ${minutes} мин` : `${hours} ч`;
    const days = Math.floor(hours / 24);
    const rest = hours % 24;
    return rest > 0 ? `${days} д ${rest} ч` : `${days} д`;
  }

  function plural(n, one, few, many) {
    const abs = Math.abs(n) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  }

  function initials(name) {
    return String(name || '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toUpperCase();
  }

  function bullets(text) {
    return String(text || '').trim();
  }

  function create(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function nowServer() {
    return Date.now() + state.serverOffset;
  }

  /* ── Новогоднее оформление и звук ────────────────────────── */

  const SETTINGS = {
    festive: 'itdesk.festive',
    sound: 'itdesk.sound',
  };

  function readSetting(name, fallback) {
    try {
      const value = window.localStorage.getItem(name);
      if (value === null) return fallback;
      return value === '1';
    } catch {
      return fallback;
    }
  }

  function writeSetting(name, enabled) {
    try {
      window.localStorage.setItem(name, enabled ? '1' : '0');
    } catch {
      // Хранилище может быть недоступно — состояние просто не сохранится.
    }
  }

  function buildGarland() {
    const holder = els.garlandLights;
    if (!holder || holder.childElementCount > 0) return;

    const colors = ['#ff4d5e', '#ffd166', '#3ddc97', '#4d9fff', '#ff8fab'];
    const count = 25;
    const fragment = document.createDocumentFragment();

    for (let index = 0; index < count; index += 1) {
      const t = index / (count - 1);
      const inv = 1 - t;
      const y =
        4 * Math.pow(inv, 3) +
        132 * Math.pow(inv, 2) * t +
        132 * inv * Math.pow(t, 2) +
        4 * Math.pow(t, 3);
      const bulb = create('span', 'garland-light');
      bulb.style.setProperty('--x', `${(t * 100).toFixed(2)}%`);
      bulb.style.setProperty('--y', `${((y / 40) * 100).toFixed(2)}%`);
      bulb.style.setProperty('--c', colors[index % colors.length]);
      bulb.style.setProperty('--d', `${((index % 5) * 0.18).toFixed(2)}s`);
      fragment.append(bulb);
    }

    holder.append(fragment);
  }

  function buildBoardGarland() {
    const holder = els.boardGarland;
    if (!holder || holder.childElementCount > 0) return;

    const colors = ['#ff4d5e', '#ffd166', '#3ddc97', '#4d9fff', '#ff8fab'];
    const fragment = document.createDocumentFragment();
    let index = 0;

    const addLight = (x, y) => {
      const bulb = create('span', 'garland-light');
      bulb.style.setProperty('--x', `${x.toFixed(2)}%`);
      bulb.style.setProperty('--y', `${y.toFixed(2)}%`);
      bulb.style.setProperty('--c', colors[index % colors.length]);
      bulb.style.setProperty('--d', `${((index % 5) * 0.18).toFixed(2)}s`);
      fragment.append(bulb);
      index += 1;
    };

    const topCount = 17;
    for (let i = 0; i < topCount; i += 1) {
      const t = i / (topCount - 1);
      addLight(t * 100, 0);
      addLight(t * 100, 100);
    }

    const sideCount = 7;
    for (let i = 1; i < sideCount - 1; i += 1) {
      const t = i / (sideCount - 1);
      addLight(0, t * 100);
      addLight(100, t * 100);
    }

    holder.append(fragment);
  }

  function syncBoardGarland() {
    if (!els.boardGarland) return;
    const hasCards = Boolean(els.board && !els.board.hidden && els.board.childElementCount > 0);
    els.boardGarland.hidden = !state.festive || !hasCards;
  }

  function setFestive(enabled, persist = true) {
    state.festive = enabled;
    document.body.classList.toggle('festive', enabled);
    if (els.festiveToggle) {
      els.festiveToggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      els.festiveToggle.title = enabled
        ? 'Выключить новогоднее оформление'
        : 'Включить новогоднее оформление';
    }
    if (enabled) {
      buildGarland();
      buildBoardGarland();
    }
    syncBoardGarland();
    if (persist) writeSetting(SETTINGS.festive, enabled);
  }

  function setSound(enabled, persist = true) {
    state.soundEnabled = enabled;
    if (els.soundToggle) {
      els.soundToggle.textContent = enabled ? 'Звук вкл' : 'Звук выкл';
      els.soundToggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      els.soundToggle.title = enabled
        ? 'Звук при новой заявке включён'
        : 'Звук при новой заявке выключен';
    }
    if (persist) writeSetting(SETTINGS.sound, enabled);
  }

  function unlockAudio() {
    if (state.audioUnlocked) return;
    const AudioClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioClass) {
      state.audioUnlocked = true;
      return;
    }
    try {
      if (!state.audioContext) state.audioContext = new AudioClass();
      if (state.audioContext.state === 'suspended') {
        const resumed = state.audioContext.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
      }
      state.audioUnlocked = true;
    } catch {
      state.audioUnlocked = true;
    }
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

  /* ── Состояние соединения и часы ─────────────────────────── */

  function setOnline(ok) {
    const previous = state.online;
    state.online = ok;
    els.connection.classList.remove('is-loading', 'is-online', 'is-offline');
    els.connection.classList.add(ok ? 'is-online' : 'is-offline');
    els.connectionText.textContent = ok ? 'Онлайн' : 'Нет связи';

    if (previous === true && !ok) {
      showToast('Нет связи с сервером. Пробую снова…', true);
    } else if (previous === false && ok && state.tickets.length >= 0) {
      showToast('Связь с сервером восстановлена');
    }
  }

  function tickClock() {
    const now = Date.now();
    els.clock.textContent = formatTime(now);
    const today = formatDate(now);
    els.today.textContent = today.charAt(0).toUpperCase() + today.slice(1);
  }

  /* ── Загрузка данных ─────────────────────────────────────── */

  let summaryLoading = false;
  let ticketsRequest = 0;
  let activityLoading = false;

  async function loadSummary() {
    if (summaryLoading) return false;
    summaryLoading = true;
    try {
      const response = await fetch('/api/summary', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      applySummary(data);
      setOnline(true);
      return true;
    } catch (error) {
      console.warn('[dashboard] summary', error);
      setOnline(false);
      return false;
    } finally {
      summaryLoading = false;
    }
  }

  async function loadActivity() {
    if (activityLoading) return false;
    activityLoading = true;
    try {
      const after = state.lastEventId === null ? 0 : state.lastEventId;
      const response = await fetch('/api/activity?after=' + after, { cache: 'no-store' });
      if (!response.ok) return false;
      const data = await response.json();
      const firstLoad = state.lastEventId === null;
      state.lastEventId = Number(data.lastId) || 0;
      if (!firstLoad && Array.isArray(data.events) && data.events.some((event) => event.type === 'closed')) {
        playCloseTicketSound();
      }
      return true;
    } catch (error) {
      console.warn('[dashboard] activity', error);
      return false;
    } finally {
      activityLoading = false;
    }
  }

  function applySummary(data) {
    const previousPageSize = state.meta.pageSize;
    state.meta = {
      ...state.meta,
      title: data.meta?.title || state.meta.title,
      subtitle: data.meta?.subtitle || state.meta.subtitle,
      pageSize: Math.max(1, Number(data.meta?.pageSize) || state.meta.pageSize),
      rotateMs: Math.max(3000, Number(data.meta?.rotateMs) || state.meta.rotateMs),
      timezone: data.meta?.timezone || state.meta.timezone,
    };

    els.pageTitle.textContent = state.meta.title;
    els.pageSubtitle.textContent = state.meta.subtitle;
    document.title = `${state.meta.title} · табло`;
    els.statNew.textContent = numberFormat.format(Number(data.newCount) || 0);
    els.statProgress.textContent = numberFormat.format(Number(data.inProgressCount) || 0);
    els.statActive.textContent = numberFormat.format(Number(data.activeCount) || 0);
    els.statClosed.textContent = numberFormat.format(Number(data.closedToday) || 0);
    els.statAvg.textContent =
      data.avgResolutionMs == null ? '—' : formatDuration(Number(data.avgResolutionMs) || 0);

    formatterCache.clear();
    tickClock();

    if (state.tickets.length > 0 && state.meta.pageSize !== previousPageSize) {
      const pages = pageCount();
      if (state.page > pages - 1) state.page = pages - 1;
      renderBoard();
      resetRotation();
    }
  }

  async function loadPeopleStats() {
    try {
      const response = await fetch('/api/stats/people', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      state.peopleStats = Array.isArray(data.people) ? data.people : [];
      syncAssigneeFilterOptions();
      if (state.filter === 'stats') renderStats();
      return true;
    } catch (error) {
      console.warn('[dashboard] people stats', error);
      if (state.filter === 'stats') renderStats();
      return false;
    }
  }

  function syncAssigneeFilterOptions() {
    const select = els.assigneeFilter;
    if (!select) return;
    const current = state.assigneeFilter || '';
    const options = [
      { value: '', label: 'Все исполнители' },
      { value: 'none', label: 'Не назначен' },
      ...state.peopleStats.map((p) => ({ value: String(p.id), label: p.name || ('ID ' + p.id) })),
    ];
    const seen = new Set();
    const unique = [];
    for (const opt of options) {
      if (seen.has(opt.value)) continue;
      seen.add(opt.value);
      unique.push(opt);
    }
    const signature = unique.map((o) => `${o.value}:${o.label}`).join('|');
    if (signature !== state.assigneeOptionsSignature) {
      state.assigneeOptionsSignature = signature;
      select.replaceChildren();
      for (const opt of unique) {
        const o = create('option', '', opt.label);
        o.value = opt.value;
        select.append(o);
      }
    }
    const has = Array.from(select.options).some((o) => o.value === current);
    select.value = has ? current : '';
    state.assigneeFilter = select.value;
  }

  async function loadTickets(options = {}) {
    const requestId = ++ticketsRequest;
    const contextKey = `${state.filter}|${state.query}|${state.assigneeFilter}`;

    try {
      const params = new URLSearchParams({
        status: state.filter === 'stats' ? 'all' : state.filter,
        q: state.query,
        limit: '500',
      });
      if (state.assigneeFilter) params.set('assignee', state.assigneeFilter);
      const response = await fetch(`/api/tickets?${params.toString()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (requestId !== ticketsRequest) return false;

      state.total = Number(data.total) || 0;
      state.serverOffset = Number(data.serverTime) - Date.now();

      const incomingTickets = Array.isArray(data.tickets) ? data.tickets : [];
      const incomingIds = new Set(incomingTickets.map((ticket) => String(ticket.id)));
      const firstLoad = state.knownTicketIds === null;
      const freshIds = firstLoad
        ? []
        : Array.from(incomingIds).filter((id) => !state.knownTicketIds.has(id));
      if (firstLoad) {
        state.knownTicketIds = new Set(incomingIds);
      } else {
        incomingIds.forEach((id) => state.knownTicketIds.add(id));
      }

      const signature = JSON.stringify(incomingTickets);
      const contextChanged = contextKey !== state.renderedContext;
      const pageBefore = state.page;
      const dataChanged = signature !== state.signature || contextChanged;

      state.tickets = incomingTickets;
      state.signature = signature;
      state.renderedContext = contextKey;

      const pages = pageCount();
      if (state.page > pages - 1) state.page = pages - 1;
      if (state.page < 0) state.page = 0;

      if (dataChanged) {
        renderBoard();
      } else {
        renderFooter();
        updateTimers();
      }

      if (contextChanged || state.page !== pageBefore) {
        resetRotation();
      }

      els.lastUpdate.textContent = `обновлено ${formatTime(Number(data.serverTime) || Date.now())}`;
      setOnline(true);

      if (!firstLoad && !contextChanged && freshIds.length > 0) {
        playNewTicketSound();
      }
      return true;
    } catch (error) {
      console.warn('[dashboard] tickets', error);
      setOnline(false);
      if (options.manual) showToast('Не удалось обновить список заявок', true);
      return false;
    }
  }

  async function refreshAll(options = {}) {
    els.refreshBtn.classList.add('is-spinning');
    if (options.manual) resetRotation();
    try {
      await Promise.all([loadSummary(), loadTickets(options), loadPeopleStats(), loadActivity()]);
      if (state.filter === 'stats') renderStats();
    } finally {
      window.setTimeout(() => els.refreshBtn.classList.remove('is-spinning'), 350);
    }
  }

  /* ── Список и страницы ───────────────────────────────────── */

  function effectivePageSize() {
    const configured = Math.max(1, state.meta.pageSize || 6);
    const board = els.board;
    if (!board) return configured;

    const styles = getComputedStyle(board);
    const cols = (styles.gridTemplateColumns || '').split(' ').filter(Boolean).length || 1;
    const gap = parseFloat(styles.rowGap || styles.gap || '16') || 16;
    const rect = board.getBoundingClientRect();
    const footer = document.querySelector('.bottom-bar');
    const footerH = footer ? footer.getBoundingClientRect().height : 84;
    // Запас под нижнюю панель/отступы, чтобы следующая карточка не уходила за край экрана.
    const available = window.innerHeight - rect.top - footerH - 28;
    const minCardH = 250;
    const rows = Math.max(1, Math.floor((available + gap) / (minCardH + gap)));
    const fit = Math.max(1, cols * rows);

    // Не показываем больше, чем настроено на сервере, но и не даём карточкам уходить вниз.
    return Math.min(configured, fit);
  }

  function pageCount() {
    const size = effectivePageSize();
    return Math.max(1, Math.ceil(state.tickets.length / size));
  }

  function visibleTickets() {
    const size = effectivePageSize();
    const start = state.page * size;
    return state.tickets.slice(start, start + size);
  }

  function updateTabs() {
    els.tabs.querySelectorAll('.tab').forEach((tab) => {
      const isActive = tab.dataset.filter === state.filter;
      tab.classList.toggle('is-active', isActive);
      tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
      tab.tabIndex = isActive ? 0 : -1;
    });
  }

  function selectedAssigneeLabel() {
    const v = state.assigneeFilter || '';
    if (!v) return '';
    if (v === 'none') return 'Не назначен';
    const found = state.peopleStats.find((p) => String(p.id) === String(v));
    return found ? found.name : ('ID ' + v);
  }

  function updateBoardHint() {
    const base = (FILTERS[state.filter] || FILTERS.active).hint;
    const parts = [base];
    const who = selectedAssigneeLabel();
    if (who) parts.push('исполнитель: ' + who);
    if (state.filter === 'stats') {
      els.boardHint.textContent = parts.join(' · ');
      return;
    }
    if (state.query) {
      const count = state.tickets.length;
      parts.push(`найдено ${count} ${plural(count, 'заявка', 'заявки', 'заявок')}`);
    }
    els.boardHint.textContent = parts.join(' · ');
  }

  function renderEmpty() {
    const filter = FILTERS[state.filter] || FILTERS.active;
    const who = selectedAssigneeLabel();
    if (state.filter === 'stats') {
      els.emptyTitle.textContent = filter.emptyTitle;
      els.emptyText.textContent = who ? `Для исполнителя «${who}» пока нет данных.` : filter.emptyText;
    } else if (state.query) {
      els.emptyTitle.textContent = 'Ничего не найдено';
      els.emptyText.textContent = `По запросу «${state.query}»${who ? ` у исполнителя «${who}»` : ''} заявок нет. Попробуйте изменить условие поиска.`;
    } else if (who) {
      els.emptyTitle.textContent = 'Заявок нет';
      els.emptyText.textContent = `У исполнителя «${who}» нет заявок в этом разделе.`;
    } else {
      els.emptyTitle.textContent = filter.emptyTitle;
      els.emptyText.textContent = filter.emptyText;
    }
    els.empty.hidden = false;
    els.board.hidden = true;
    if (els.statsView) els.statsView.hidden = true;
  }

  function renderStats() {
    const rows = Array.isArray(state.peopleStats) ? state.peopleStats.slice() : [];
    const who = state.assigneeFilter;
    let filtered = rows;
    if (who === 'none') filtered = [];
    else if (who) filtered = rows.filter((p) => String(p.id) === String(who));

    els.board.hidden = true;
    els.empty.hidden = true;
    if (els.statsView) els.statsView.hidden = false;
    if (els.statsBody) {
      els.statsBody.replaceChildren(...filtered.map((p) => {
        const tr = document.createElement('tr');
        const nameTd = document.createElement('td');
        nameTd.className = 'stats-person';
        const nameBtn = document.createElement('button');
        nameBtn.type = 'button';
        nameBtn.className = 'stats-person-btn';
        nameBtn.textContent = p.name || ('ID ' + p.id);
        nameBtn.title = 'Показать заявки этого исполнителя';
        nameBtn.addEventListener('click', () => {
          state.assigneeFilter = String(p.id);
          if (els.assigneeFilter) els.assigneeFilter.value = state.assigneeFilter;
          state.filter = 'active';
          state.page = 0;
          updateTabs();
          refreshAll({ manual: false }).catch(() => {});
        });
        nameTd.append(nameBtn);

        const cells = [
          numberFormat.format(p.inProgressCount || 0),
          numberFormat.format(p.activeCount || 0),
          numberFormat.format(p.closedCount || 0),
          numberFormat.format(p.closedToday || 0),
          p.avgResolutionMs == null ? '—' : formatDuration(Number(p.avgResolutionMs) || 0),
          p.lastClosedAt ? formatFull(p.lastClosedAt) : '—',
        ];
        tr.append(nameTd);
        for (const value of cells) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        return tr;
      }));
    }
    const hasRows = filtered.length > 0;
    if (els.statsEmpty) {
      if (who === 'none') {
        els.statsEmpty.textContent = 'Для «Не назначен» персональная статистика не ведётся (нет конкретного исполнителя).';
        els.statsEmpty.hidden = false;
      } else {
        els.statsEmpty.textContent = selectedAssigneeLabel()
          ? `Для исполнителя «${selectedAssigneeLabel()}» пока нет данных.`
          : 'Пока нет назначенных заявок для статистики.';
        els.statsEmpty.hidden = hasRows;
      }
    }
    syncBoardGarland();
    updateBoardHint();
    renderFooter();
    updateTimers();
  }

  function renderBoard() {
    if (state.filter === 'stats') {
      renderStats();
      return;
    }
    if (els.statsView) els.statsView.hidden = true;
    const items = visibleTickets();
    if (items.length === 0) {
      els.board.replaceChildren();
      renderEmpty();
    } else {
      els.empty.hidden = true;
      els.board.hidden = false;
      els.board.replaceChildren(...items.map(createCard));
    }

    syncBoardGarland();
    updateBoardHint();
    renderFooter();
    updateTimers();

    if (!state.rotateStartedAt) resetRotation();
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
    const card = create('article', `card status-${ticket.status}`);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute(
      'aria-label',
      `Заявка ${ticket.number}, кабинет ${ticket.cabinet}, ${ticket.statusLabel}. Открыть подробности`,
    );
    card.dataset.id = String(ticket.id);

    const age = nowServer() - Number(ticket.createdAt);
    if (ticket.status === 'new' && age > 2 * 60 * 60 * 1000) {
      card.classList.add('is-urgent');
    }

    const top = create('div', 'card-top');
    top.append(create('span', 'ticket-number', ticket.number));
    top.append(create('span', `badge badge-${ticket.status}`, ticket.statusLabel));

    const main = create('div', 'card-main');
    const text = create('div', 'card-text');

    const cabinet = create('div', 'card-cabinet');
    cabinet.append(create('span', 'cabinet-label', 'Каб.'));
    cabinet.append(create('span', 'cabinet-value', displayCabinet(ticket.cabinet)));

    const problem = create('p', 'card-problem', ticket.problem);
    problem.title = ticket.problem;

    text.append(cabinet, problem);
    main.append(text);

    if (ticket.coverPhotoId) {
      const thumb = create('div', 'card-thumb');
      const image = document.createElement('img');
      image.src = `/media/${ticket.coverPhotoId}`;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => thumb.remove());
      thumb.append(image);
      if (Number(ticket.photoCount) > 1) {
        thumb.append(create('span', 'photo-count', `+${Number(ticket.photoCount) - 1}`));
      }
      main.append(thumb);
    }

    const foot = create('div', 'card-foot');
    const elapsed = create('span', 'card-elapsed');
    elapsed.innerHTML = ICONS.clock;
    const timer = create('span', '', '—');
    timer.dataset.timer = ticket.status;
    timer.dataset.start = String(ticket.status === 'in_progress' ? (ticket.takenAt || ticket.createdAt) : ticket.createdAt);
    if (ticket.status === 'closed') {
      timer.dataset.end = String(ticket.closedAt || ticket.updatedAt);
    }
    elapsed.title = `Создана: ${formatFull(ticket.createdAt)}`;
    elapsed.append(timer);

    const person = create('span', 'card-person');
    if (ticket.assignee) {
      person.append(create('span', 'person-dot'));
      person.append(create('span', '', ticket.assignee.name));
      person.title = `Исполнитель: ${ticket.assignee.name}`;
    } else {
      person.classList.add('is-unassigned');
      person.append(create('span', '', 'Не назначена'));
    }

    foot.append(elapsed, person);
    card.append(top, main, foot);

    card.addEventListener('click', () => openDetail(ticket.id));
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openDetail(ticket.id);
      }
    });

    return card;
  }

  function renderFooter() {
    if (state.filter === 'stats') {
      const count = Array.isArray(state.peopleStats)
        ? (state.assigneeFilter && state.assigneeFilter !== 'none'
            ? state.peopleStats.filter((p) => String(p.id) === String(state.assigneeFilter)).length
            : (state.assigneeFilter === 'none' ? 0 : state.peopleStats.length))
        : 0;
      els.remainingCount.textContent = String(count);
      els.remainingLabel.textContent = plural(count, 'исполнитель', 'исполнителя', 'исполнителей');
      els.pageLabel.textContent = 'Статистика';
      els.dots.replaceChildren();
      els.progressBar.style.width = '100%';
      els.progressBar.style.transform = 'scaleX(1)';
      els.rotateToggle.hidden = true;
      els.rotateLabel.textContent = 'автообновление';
      return;
    }

    els.rotateToggle.hidden = false;
    const pages = pageCount();
    const size = effectivePageSize();
    const shown = visibleTickets().length;
    const totalLoaded = state.tickets.length;
    const remaining = Math.max(0, totalLoaded - (state.page + 1) * size);

    if (remaining > 0) {
      els.remainingCount.textContent = 'Ещё ' + remaining;
      els.remainingLabel.textContent = plural(remaining, 'заявка', 'заявки', 'заявок');
    } else {
      els.remainingCount.textContent = totalLoaded > 0 ? 'все' : '0';
      els.remainingLabel.textContent = totalLoaded > 0 ? 'заявки показаны' : 'заявок';
    }

    els.pageLabel.textContent = 'Страница ' + (state.page + 1) + ' из ' + pages;

    els.dots.replaceChildren();
    for (let index = 0; index < pages; index += 1) {
      const dot = create('button', 'dot' + (index === state.page ? ' is-active' : ''));
      dot.type = 'button';
      dot.setAttribute('aria-label', 'Страница ' + (index + 1));
      dot.setAttribute('aria-current', index === state.page ? 'page' : 'false');
      dot.title = 'Страница ' + (index + 1);
      dot.addEventListener('click', () => goToPage(index));
      els.dots.append(dot);
    }

    els.rotateToggle.textContent = state.paused ? 'Продолжить' : 'Пауза';
    els.rotateToggle.setAttribute('aria-pressed', state.paused ? 'true' : 'false');

    if (shown === 0) {
      els.rotateLabel.textContent = '\u2014';
    } else if (pages <= 1) {
      els.rotateLabel.textContent = '1 стр.';
    } else if (state.paused) {
      els.rotateLabel.textContent = 'пауза';
    }
  }

  function goToPage(index) {
    const pages = pageCount();
    const target = Math.max(0, Math.min(pages - 1, index));
    if (target === state.page) {
      resetRotation();
      return;
    }
    state.page = target;
    renderBoard();
    resetRotation();
  }

  /* ── Живые таймеры ───────────────────────────────────────── */

  function updateTimers() {
    const now = nowServer();
    document.querySelectorAll('[data-timer]').forEach((node) => {
      const status = node.dataset.timer;
      const start = Number(node.dataset.start);
      if (!Number.isFinite(start)) return;

      let urgent = false;
      if (status === 'closed') {
        const end = Number(node.dataset.end) || now;
        node.textContent = `Решено за ${formatDuration(end - start)}`;
      } else if (status === 'in_progress') {
        const elapsed = now - start;
        node.textContent = `В работе ${formatDuration(elapsed)}`;
        urgent = elapsed > 24 * 60 * 60 * 1000;
      } else {
        const elapsed = now - start;
        node.textContent = `Ожидает ${formatDuration(elapsed)}`;
        urgent = elapsed > 2 * 60 * 60 * 1000;
      }

      const holder = node.closest('.card-elapsed');
      if (holder) holder.classList.toggle('is-old', urgent);
    });
  }

  /* ── Автопрокрутка ───────────────────────────────────────── */

  let progressAnimation = null;

  function canRotate() {
    return (
      state.filter !== 'stats' &&
      pageCount() > 1 &&
      state.tickets.length > effectivePageSize() &&
      !state.paused &&
      !state.modalOpen &&
      !state.searchFocused &&
      document.visibilityState === 'visible'
    );
  }

  function restartProgress() {
    if (typeof els.progressBar.animate !== 'function') return;
    if (progressAnimation) {
      progressAnimation.cancel();
      progressAnimation = null;
    }
    if (pageCount() <= 1 || state.tickets.length <= effectivePageSize()) return;

    progressAnimation = els.progressBar.animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: state.meta.rotateMs, easing: 'linear', fill: 'both' },
    );
    if (state.paused) progressAnimation.pause();
  }

  function resetRotation() {
    state.rotateStartedAt = performance.now();
    restartProgress();
    rotationTick();
  }

  function rotationTick() {
    if (state.filter === 'stats' || !state.rotateStartedAt) return;

    if (!canRotate()) {
      if (state.paused) {
        els.rotateLabel.textContent = 'пауза';
      } else if (state.modalOpen) {
        els.rotateLabel.textContent = 'стоп';
      } else if (pageCount() <= 1) {
        els.rotateLabel.textContent = state.tickets.length ? '1 стр.' : '—';
      }
      return;
    }

    const elapsed = performance.now() - state.rotateStartedAt;
    const left = Math.max(0, Math.ceil((state.meta.rotateMs - elapsed) / 1000));
    els.rotateLabel.textContent = `${left} с`;

    if (elapsed >= state.meta.rotateMs) {
      state.page = (state.page + 1) % pageCount();
      renderBoard();
      resetRotation();
    }
  }

  function togglePause() {
    state.paused = !state.paused;
    els.rotateToggle.textContent = state.paused ? 'Продолжить' : 'Пауза';
    els.rotateToggle.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
    resetRotation();
  }

  /* ── Детали заявки ───────────────────────────────────────── */

  /* ── Web admin ─────────────────────────────────────────────────────── */

  function updateAdminUi() {
    const logged = Boolean(state.admin);
    if (els.adminLoginBtn) els.adminLoginBtn.hidden = logged;
    if (els.adminBadge) els.adminBadge.hidden = !logged;
    if (els.adminBadgeName) els.adminBadgeName.textContent = logged ? String(state.admin.name || 'Администратор') : '';
    if (els.soundMenu && !logged) els.soundMenu.open = false;
    if (logged) adminLoadSounds().catch(() => {});
  }

  async function loadAdmin() {
    try {
      const r = await fetch('/api/admin/me', { cache: 'no-store', credentials: 'same-origin' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      state.admin = data && data.authenticated ? data.user : null;
    } catch {
      state.admin = null;
    }
    updateAdminUi();
  }

  function openLoginModal() {
    state.loginModalOpen = true;
    els.loginError.hidden = true;
    els.loginError.textContent = '';
    els.loginPassword.value = '';
    els.loginModal.hidden = false;
    document.body.classList.add('modal-open');
    window.setTimeout(() => (els.loginMaxId.value ? els.loginPassword : els.loginMaxId).focus(), 30);
  }

  function closeLoginModal() {
    if (!state.loginModalOpen) return;
    state.loginModalOpen = false;
    els.loginModal.hidden = true;
    if (!state.modalOpen) document.body.classList.remove('modal-open');
  }

  async function submitLogin(event) {
    event.preventDefault();
    const maxId = String(els.loginMaxId.value || '').trim();
    const password = String(els.loginPassword.value || '');
    els.loginError.hidden = true;
    els.loginError.textContent = '';
    if (!/^\d+$/.test(maxId) || !password) {
      els.loginError.textContent = 'Введите ID MAX и пароль.';
      els.loginError.hidden = false;
      return;
    }
    els.loginSubmitBtn.disabled = true;
    try {
      const r = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxId: Number(maxId), password }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Ошибка входа');
      state.admin = data.user;
      updateAdminUi();
      closeLoginModal();
      showToast('Вход выполнен: ' + (state.admin?.name || 'администратор'));
      if (state.modalOpen && state.modalId) openDetail(state.modalId);
    } catch (err) {
      els.loginError.textContent = err.message || 'Ошибка входа';
      els.loginError.hidden = false;
    } finally {
      els.loginSubmitBtn.disabled = false;
    }
  }

  async function logoutAdmin() {
    try {
      await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {}
    state.admin = null;
    updateAdminUi();
    showToast('Вы вышли из режима администратора');
    if (state.modalOpen && state.modalId) openDetail(state.modalId);
  }

  async function adminPatchTicket(id, payload) {
    const r = await fetch('/api/admin/tickets/' + id, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Ошибка сохранения');
    return data;
  }

  async function adminSetStatus(id, status) {
    const r = await fetch('/api/admin/tickets/' + id + '/status', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Ошибка смены статуса');
    return data;
  }

  async function adminDeleteTicket(id) {
    const r = await fetch('/api/admin/tickets/' + id, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Ошибка удаления');
    return data;
  }

  async function adminAddComment(id, text) {
    const r = await fetch('/api/admin/tickets/' + id + '/comment', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Ошибка отправки комментария');
    return data;
  }

  async function adminFetchAssignees() {
    const r = await fetch('/api/admin/assignees', { cache: 'no-store', credentials: 'same-origin' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Не удалось загрузить список администраторов');
    return Array.isArray(data.assignees) ? data.assignees : [];
  }

  async function adminAssignTicket(id, assigneeId) {
    const r = await fetch('/api/admin/tickets/' + id + '/assign', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assigneeId }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Ошибка назначения исполнителя');
    return data;
  }

  function fillSoundSelect(select, sounds, current) {
    if (!select) return;
    select.replaceChildren();
    sounds.forEach((sound) => {
      const opt = create('option', '', sound.name || String(sound.id));
      opt.value = String(sound.id);
      select.append(opt);
    });
    if (current) select.value = String(current);
  }

  function setSoundHint(hint, sounds, current) {
    if (!hint) return;
    const selected = sounds.find((sound) => String(sound.id) === String(current));
    hint.textContent =
      'Сейчас: ' + (selected ? selected.name : current || 'Стандартный') + ' · сервер: ' + window.location.host;
  }

  async function adminLoadSounds() {
    const r = await fetch('/api/sounds', { cache: 'no-store', credentials: 'same-origin' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Не удалось получить список звуков');
    const sounds = Array.isArray(data.sounds) ? data.sounds : [];
    fillSoundSelect(els.adminSoundSelect, sounds, data.current);
    fillSoundSelect(els.adminCloseSoundSelect, sounds, data.closeCurrent);
    setSoundHint(els.adminSoundHint, sounds, data.current);
    setSoundHint(els.adminCloseSoundHint, sounds, data.closeCurrent);
    return data;
  }

  async function adminSetSound(name, kind = 'new') {
    const r = await fetch('/api/admin/sounds', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, kind }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Не удалось установить звук');
    return data;
  }

  async function adminUploadSound(file) {
    const body = await file.arrayBuffer();
    const r = await fetch('/api/admin/sounds/upload?name=' + encodeURIComponent(file.name), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'audio/mpeg' },
      body,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Не удалось загрузить mp3');
    return data;
  }

  function buildAdminPanel(ticket) {
    const wrap = create('div', 'admin-panel');
    wrap.append(create('div', 'admin-panel-title', 'Режим администратора'));

    // status
    const statusRow = create('div', 'admin-actions-row');
    statusRow.append(create('span', 'detail-label', 'Статус:'));
    const statuses = [
      { value: 'new', label: 'Новая', cls: 'status-new' },
      { value: 'in_progress', label: 'В работе', cls: 'status-progress' },
      { value: 'closed', label: 'Закрыта', cls: 'status-closed' },
    ];
    statuses.forEach((s) => {
      const btn = create('button', 'btn-status ' + s.cls + (ticket.status === s.value ? ' is-active' : ''), s.label);
      btn.type = 'button';
      btn.disabled = ticket.status === s.value;
      btn.addEventListener('click', async () => {
        try {
          btn.disabled = true;
          await adminSetStatus(ticket.id, s.value);
          showToast('Статус обновлён');
          await refreshAll();
          if (state.modalOpen && state.modalId === ticket.id) await openDetail(ticket.id);
        } catch (err) {
          showToast(err.message || 'Ошибка', true);
          btn.disabled = false;
        }
      });
      statusRow.append(btn);
    });
    wrap.append(statusRow);

    wrap.append(create('div', 'admin-divider'));

    // assignee
    const assigneeLabel = create('label', 'field');
    assigneeLabel.append(create('span', 'field-label', 'Исполнитель'));
    const assigneeRow = create('div', 'admin-actions-row admin-assign-row');
    const assigneeSelect = create('select', 'field-input admin-select');
    const loadingOpt = create('option', '', 'Загрузка списка...');
    loadingOpt.value = '';
    assigneeSelect.append(loadingOpt);
    assigneeSelect.disabled = true;
    const assignBtn = create('button', 'btn-secondary', 'Назначить');
    assignBtn.type = 'button';
    assignBtn.disabled = ticket.status === 'closed';
    assigneeRow.append(assigneeSelect, assignBtn);
    assigneeLabel.append(assigneeRow);
    const assigneeHint = create('div', 'field-hint', 'Показываются администраторы MAX по имени из MAX.');
    wrap.append(assigneeLabel, assigneeHint);

    (async () => {
      try {
        const list = await adminFetchAssignees();
        assigneeSelect.replaceChildren();
        const placeholder = create('option', '', 'Выберите исполнителя...');
        placeholder.value = '';
        assigneeSelect.append(placeholder);
        list.forEach((a) => {
          const label = a.known === false ? ('ID ' + a.id + ' (имя появится после сообщения боту)') : (a.name || ('ID ' + a.id));
          const opt = create('option', '', label);
          opt.value = String(a.id);
          assigneeSelect.append(opt);
        });
        if (ticket.assignee && ticket.assignee.id) {
          const current = String(ticket.assignee.maxId || ticket.assignee.id);
          const exists = Array.from(assigneeSelect.options).some((o) => o.value === current);
          if (!exists) {
            const opt = create('option', '', ticket.assignee.name || ('ID ' + current));
            opt.value = current;
            assigneeSelect.append(opt);
          }
          assigneeSelect.value = current;
        }
        assigneeSelect.disabled = list.length === 0 || ticket.status === 'closed';
        assignBtn.disabled = ticket.status === 'closed' || list.length === 0;
        if (list.length === 0) {
          assigneeHint.textContent = 'Список пуст: проверьте MAX_ADMIN_IDS в .env и перезапустите приложение.';
        } else if (list.some((a) => a.known === false)) {
          assigneeHint.textContent = 'Админы, которые ещё не писали боту, показаны по ID — имя появится после первого сообщения в MAX.';
        }
      } catch (err) {
        assigneeSelect.replaceChildren();
        const opt = create('option', '', 'Не удалось загрузить список');
        opt.value = '';
        assigneeSelect.append(opt);
        assigneeSelect.disabled = true;
        assignBtn.disabled = true;
        assigneeHint.textContent = err.message || 'Ошибка загрузки списка администраторов.';
      }
    })();

    assignBtn.addEventListener('click', async () => {
      const assigneeId = Number(assigneeSelect.value);
      if (!Number.isSafeInteger(assigneeId) || assigneeId <= 0) {
        showToast('Выберите исполнителя из списка', true);
        return;
      }
      assignBtn.disabled = true;
      try {
        await adminAssignTicket(ticket.id, assigneeId);
        showToast('Исполнитель назначен');
        await refreshAll();
        if (state.modalOpen && state.modalId === ticket.id) await openDetail(ticket.id);
      } catch (err) {
        showToast(err.message || 'Ошибка назначения', true);
        assignBtn.disabled = false;
      }
    });

    wrap.append(create('div', 'admin-divider'));

    // edit
    const form = create('div', 'login-form');
    const cabLabel = create('label', 'field');
    cabLabel.append(create('span', 'field-label', 'Кабинет / место'));
    const cabInput = create('input', 'field-input');
    cabInput.type = 'text';
    cabInput.value = ticket.cabinet || '';
    cabInput.maxLength = 160;
    cabLabel.append(cabInput);

    const probLabel = create('label', 'field');
    probLabel.append(create('span', 'field-label', 'Описание проблемы'));
    const probInput = create('textarea', 'field-input field-textarea');
    probInput.value = ticket.problem || '';
    probInput.maxLength = 4000;
    probLabel.append(probInput);

    const saveRow = create('div', 'form-actions');
    const saveBtn = create('button', 'btn-primary', 'Сохранить изменения');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', async () => {
      const cabinet = cabInput.value.trim();
      const problem = probInput.value.trim();
      if (!cabinet || !problem) { showToast('Кабинет и описание не должны быть пустыми', true); return; }
      saveBtn.disabled = true;
      try {
        await adminPatchTicket(ticket.id, { cabinet, problem });
        showToast('Заявка сохранена');
        await refreshAll();
        if (state.modalOpen && state.modalId === ticket.id) await openDetail(ticket.id);
      } catch (err) {
        showToast(err.message || 'Ошибка', true);
      } finally {
        saveBtn.disabled = false;
      }
    });
    saveRow.append(saveBtn);
    form.append(cabLabel, probLabel, saveRow);
    wrap.append(form);

    wrap.append(create('div', 'admin-divider'));

    // comment
    const commentLabel = create('label', 'field');
    commentLabel.append(create('span', 'field-label', 'Комментарий от администратора'));
    const commentInput = create('textarea', 'field-input field-textarea');
    commentInput.placeholder = 'Напишите комментарий для истории заявки...';
    commentInput.maxLength = 2000;
    commentLabel.append(commentInput);
    const commentRow = create('div', 'form-actions');
    const commentBtn = create('button', 'btn-secondary', 'Добавить комментарий');
    commentBtn.type = 'button';
    commentBtn.addEventListener('click', async () => {
      const text = commentInput.value.trim();
      if (!text) { showToast('Введите текст комментария', true); return; }
      commentBtn.disabled = true;
      try {
        await adminAddComment(ticket.id, text);
        commentInput.value = '';
        showToast('Комментарий добавлен');
        await refreshAll();
        if (state.modalOpen && state.modalId === ticket.id) await openDetail(ticket.id);
      } catch (err) {
        showToast(err.message || 'Ошибка', true);
      } finally {
        commentBtn.disabled = false;
      }
    });
    commentRow.append(commentBtn);
    wrap.append(commentLabel, commentRow);

    wrap.append(create('div', 'admin-divider'));

    // delete
    const danger = create('div', 'admin-danger-row');
    danger.append(create('span', 'admin-danger-note', 'Удаление уберёт заявку, комментарии и фото безвозвратно.'));
    const delBtn = create('button', 'btn-danger', 'Удалить заявку');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      if (!window.confirm('Удалить заявку ' + ticket.number + '? Это действие необратимо.')) return;
      delBtn.disabled = true;
      try {
        await adminDeleteTicket(ticket.id);
        closeDetail();
        showToast('Заявка удалена');
        await refreshAll();
      } catch (err) {
        showToast(err.message || 'Ошибка', true);
        delBtn.disabled = false;
      }
    });
    danger.append(delBtn);
    wrap.append(danger);

    return wrap;
  }

  function showDetailLoading() {
    const wrap = create('div', 'detail-loading');
    wrap.append(create('span', 'spinner'));
    wrap.append(create('span', '', 'Загрузка заявки...'));
    els.modalBody.replaceChildren(wrap);
  }

  function showDetailError(message) {
    els.modalBody.replaceChildren(create('div', 'detail-error', message));
  }

  async function openDetail(id) {
    if (state.detailAbort) state.detailAbort.abort();
    const controller = new AbortController();
    state.detailAbort = controller;

    state.modalOpen = true;
    state.modalId = id;
    document.body.classList.add('modal-open');
    els.modal.hidden = false;
    els.modalTitle.textContent = 'Заявка';
    els.modalSubtitle.textContent = 'Загрузка...';
    showDetailLoading();
    els.modalClose.focus({ preventScroll: true });

    try {
      const response = await fetch('/api/tickets/' + id, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (state.modalId !== id) return;
      renderDetail(data);
    } catch (error) {
      if (error.name === 'AbortError') return;
      if (state.modalId !== id) return;
      console.warn('[dashboard] detail', error);
      showDetailError('Не удалось загрузить заявку. Попробуйте открыть ещё раз.');
    }
  }

  function renderDetail(data) {
    const ticket = data.ticket;
    const photos = Array.isArray(data.photos) ? data.photos : [];
    const comments = Array.isArray(data.comments) ? data.comments : [];
    const events = Array.isArray(data.events) ? data.events : [];

    els.modalTitle.textContent = `Заявка ${ticket.number}`;
    els.modalSubtitle.textContent = `Кабинет ${ticket.cabinet} • создана ${formatFull(ticket.createdAt)}`;

    const body = document.createDocumentFragment();

    const meta = create('div', 'detail-meta');
    meta.append(create('span', 'detail-meta-item', 'Автор: ' + (ticket.author?.name || '—')));
    if (ticket.contactPhone) meta.append(create('span', 'detail-meta-item', 'Телефон: ' + ticket.contactPhone));
    body.append(meta);

    const top = create('div', 'detail-top');
    top.append(create('span', `badge badge-${ticket.status}`, ticket.statusLabel));

    const person = create('span', 'detail-person');
    if (ticket.assignee) {
      person.append(document.createTextNode('Исполнитель: '));
      person.append(create('strong', '', ticket.assignee.name));
    } else {
      person.append(document.createTextNode('Исполнитель не назначен'));
    }
    top.append(person);

    const statusTimer = create('span', 'detail-time', '—');
    statusTimer.dataset.timer = ticket.status;
    statusTimer.dataset.start = String(
      ticket.status === 'in_progress' ? (ticket.takenAt || ticket.createdAt) : ticket.createdAt,
    );
    if (ticket.status === 'closed') statusTimer.dataset.end = String(ticket.closedAt || ticket.updatedAt);
    top.append(statusTimer);
    body.append(top);

    body.append(
      section('Проблема', create('p', 'detail-text', ticket.problem)),
    );

    if (ticket.closeReason) {
      body.append(
        section('Решение', create('p', 'detail-text detail-close-reason', ticket.closeReason)),
      );
    }

    if (photos.length > 0) {
      body.append(section('Фото', photoGrid(photos, ticket)));
    }

    const commentSection = section('Комментарии', buildComments(comments, ticket));
    const commentLabel = commentSection.querySelector('.detail-label');
    if (commentLabel) commentLabel.append(create('span', 'count', String(comments.length)));
    body.append(commentSection);

    if (events.length > 0) {
      const eventSection = section('История', buildEvents(events));
      const eventLabel = eventSection.querySelector('.detail-label');
      if (eventLabel) eventLabel.append(create('span', 'count', String(events.length)));
      body.append(eventSection);
    }

    if (state.admin) {
      body.append(buildAdminPanel(ticket));
    }

    els.modalBody.replaceChildren(body);
    updateTimers();
  }

  function section(label, content) {
    const wrap = create('div', 'detail-section');
    const heading = create('div', 'detail-label', label);
    wrap.append(heading, content);
    return wrap;
  }

  function photoGrid(photos, ticket) {
    const grid = create('div', 'photo-grid');
    photos.forEach((photo, index) => {
      const link = document.createElement('a');
      link.className = 'photo-item';
      link.href = photo.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', `Открыть фото ${index + 1} по заявке ${ticket.number}`);

      const image = document.createElement('img');
      image.src = photo.url;
      image.alt = `Фото ${index + 1} по заявке ${ticket.number}`;
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => {
        const fallback = create('div', 'photo-item photo-fallback', 'Фото недоступно');
        link.replaceWith(fallback);
      });
      link.append(image);
      grid.append(link);
    });
    return grid;
  }

  function buildComments(comments, ticket) {
    if (comments.length === 0) {
      return create('p', 'detail-note', 'Комментариев пока нет.');
    }

    const list = create('div', 'comment-list');
    comments.forEach((comment) => {
      const isAdmin = comment.role === 'admin';
      const isResolution = comment.kind === 'resolution';
      const item = create(
        'article',
        `comment${isAdmin ? ' is-admin' : ''}${isResolution ? ' is-resolution' : ''}`,
      );

      item.append(create('div', 'avatar', initials(comment.authorName)));

      const content = create('div', 'comment-body');
      const head = create('div', 'comment-head');
      head.append(create('span', 'comment-author', comment.authorName));

      if (isResolution) {
        head.append(create('span', 'role-badge is-resolution', 'Решение'));
      } else if (isAdmin) {
        head.append(create('span', 'role-badge is-admin', 'IT-отдел'));
      } else if (comment.role === 'system') {
        head.append(create('span', 'role-badge', 'Система'));
      }

      const time = create('span', 'comment-time', formatShort(comment.createdAt));
      time.title = formatFull(comment.createdAt);
      head.append(time);
      content.append(head);

      if (comment.text) content.append(create('p', 'comment-text', comment.text));

      if (Array.isArray(comment.photos) && comment.photos.length > 0) {
        content.append(photoGrid(comment.photos, ticket));
      }

      item.append(content);
      list.append(item);
    });
    return list;
  }

  function buildEvents(events) {
    const list = create('ol', 'event-list');
    events.forEach((event) => {
      const item = create('li', `event-item${event.type === 'closed' ? ' is-done' : ''}${event.type === 'taken' ? ' is-active' : ''}`);

      const text = create('span', 'event-text');
      if (event.actorName) {
        text.append(create('strong', '', event.actorName));
        text.append(document.createTextNode(' — '));
      }
      text.append(document.createTextNode(bullets(event.details) || EVENT_LABELS[event.type] || event.type));

      const time = create('span', 'event-time', formatShort(event.createdAt));
      time.title = formatFull(event.createdAt);

      item.append(text, time);
      list.append(item);
    });
    return list;
  }

  function closeDetail() {
    if (!state.modalOpen) return;
    state.modalOpen = false;
    state.modalId = null;
    if (state.detailAbort) {
      state.detailAbort.abort();
      state.detailAbort = null;
    }
    els.modal.hidden = true;
    document.body.classList.remove('modal-open');
    els.modalBody.replaceChildren();
    resetRotation();
  }

  /* ── Уведомления ─────────────────────────────────────────── */

  function showToast(message, isError = false) {
    window.clearTimeout(state.toastTimer);
    window.clearTimeout(state.toastHideTimer);
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', isError);
    els.toast.hidden = false;
    els.toast.classList.remove('is-visible');
    window.requestAnimationFrame(() => els.toast.classList.add('is-visible'));

    state.toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible');
      state.toastHideTimer = window.setTimeout(() => {
        els.toast.hidden = true;
      }, 230);
    }, 3400);
  }

  /* ── Фильтры и поиск ─────────────────────────────────────── */

  function filterFromHash() {
    const value = window.location.hash.replace(/^#\/?/, '');
    return Object.prototype.hasOwnProperty.call(FILTERS, value) ? value : 'active';
  }

  function activateFilter(filter, options = {}) {
    const next = Object.prototype.hasOwnProperty.call(FILTERS, filter) ? filter : 'active';
    if (options.syncHash && window.location.hash !== `#${next}`) {
      window.history.replaceState(null, '', `#${next}`);
    }

    if (state.filter === next && state.renderedContext) {
      state.page = 0;
      renderBoard();
      resetRotation();
      return;
    }

    state.filter = next;
    state.page = 0;
    updateTabs();
    updateBoardHint();
    resetRotation();
    loadTickets();
  }

  let searchTimer = null;

  function onSearchInput() {
    window.clearTimeout(searchTimer);
    const value = els.search.value.trim();
    searchTimer = window.setTimeout(() => {
      if (value === state.query) return;
      state.query = value;
      state.page = 0;
      resetRotation();
      loadTickets();
    }, 320);
  }

  /* ── Инициализация ───────────────────────────────────────── */

  function bindEvents() {
    document.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
    document.addEventListener('keydown', unlockAudio, { once: true });

    if (els.adminLoginBtn) els.adminLoginBtn.addEventListener('click', openLoginModal);
    if (els.adminLogoutBtn) els.adminLogoutBtn.addEventListener('click', logoutAdmin);
    if (els.soundMenu) {
      els.soundMenu.addEventListener('toggle', () => {
        if (els.soundMenu.open && state.admin) adminLoadSounds().catch(() => {});
      });
    }
    window.setInterval(() => {
      if (state.admin && els.soundMenu && !els.soundMenu.open) adminLoadSounds().catch(() => {});
    }, 20000);
    if (els.adminSoundRefresh) {
      els.adminSoundRefresh.addEventListener('click', async () => {
        try {
          await adminLoadSounds();
          showToast('Список звуков обновлён');
        } catch (err) {
          showToast(err.message || 'Ошибка обновления', true);
        }
      });
    }
    const bindSoundApply = (button, select, kind) => {
      if (!button) return;
      button.addEventListener('click', async () => {
        const name = String(select?.value || '');
        if (!name) { showToast('Выберите звук из списка', true); return; }
        button.disabled = true;
        try {
          const data = await adminSetSound(name, kind);
          await adminLoadSounds();
          if (data && data.current && select) select.value = String(kind === 'close' ? data.closeCurrent : data.current);
          showToast((kind === 'close' ? 'Звук закрытия установлен: ' : 'Звук установлен: ') + (name === 'default' ? 'Стандартный' : name));
        } catch (err) {
          showToast(err.message || 'Ошибка установки звука', true);
        } finally {
          button.disabled = false;
        }
      });
    };
    bindSoundApply(els.adminSoundApply, els.adminSoundSelect, 'new');
    bindSoundApply(els.adminCloseSoundApply, els.adminCloseSoundSelect, 'close');
    if (els.adminCloseSoundRefresh) {
      els.adminCloseSoundRefresh.addEventListener('click', async () => {
        try {
          await adminLoadSounds();
          showToast('Список звуков обновлён');
        } catch (err) {
          showToast(err.message || 'Ошибка обновления', true);
        }
      });
    }
    if (els.adminSoundUpload) {
      els.adminSoundUpload.addEventListener('click', async () => {
        const file = els.adminSoundFile?.files && els.adminSoundFile.files[0];
        if (!file) { showToast('Сначала выберите mp3-файл', true); return; }
        els.adminSoundUpload.disabled = true;
        try {
          const data = await adminUploadSound(file);
          if (els.adminSoundFile) els.adminSoundFile.value = '';
          await adminLoadSounds();
          if (data && data.name && els.adminSoundSelect) els.adminSoundSelect.value = String(data.name);
          showToast('Файл загружен: ' + data.name);
        } catch (err) {
          showToast(err.message || 'Ошибка загрузки', true);
        } finally {
          els.adminSoundUpload.disabled = false;
        }
      });
    }
    if (els.loginForm) els.loginForm.addEventListener('submit', submitLogin);
    if (els.loginModalClose) els.loginModalClose.addEventListener('click', closeLoginModal);
    if (els.loginCancelBtn) els.loginCancelBtn.addEventListener('click', closeLoginModal);
    if (els.loginModal) {
      els.loginModal.addEventListener('click', (event) => {
        if (event.target.closest('[data-login-close="true"]')) closeLoginModal();
      });
    }

    els.tabs.addEventListener('click', (event) => {
      const tab = event.target.closest('.tab');
      if (!tab) return;
      activateFilter(tab.dataset.filter, { syncHash: true });
    });

    els.tabs.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const tabs = Array.from(els.tabs.querySelectorAll('.tab'));
      const index = tabs.indexOf(document.activeElement);
      if (index < 0) return;
      event.preventDefault();
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      const next = tabs[(index + direction + tabs.length) % tabs.length];
      next.focus();
      activateFilter(next.dataset.filter, { syncHash: true });
    });

    els.search.addEventListener('input', onSearchInput);
    if (els.assigneeFilter) {
      els.assigneeFilter.addEventListener('change', () => {
        state.assigneeFilter = String(els.assigneeFilter.value || '');
        state.page = 0;
        resetRotation();
        if (state.filter === 'stats') renderStats();
        else loadTickets();
        updateBoardHint();
        loadPeopleStats().catch(() => {});
      });
    }
    els.search.addEventListener('focus', () => {
      state.searchFocused = true;
      resetRotation();
    });
    els.search.addEventListener('blur', () => {
      state.searchFocused = false;
      resetRotation();
    });
    els.search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && els.search.value) {
        els.search.value = '';
        onSearchInput();
      }
    });

    els.refreshBtn.addEventListener('click', () => refreshAll({ manual: true }));
    els.festiveToggle.addEventListener('click', () => {
      unlockAudio();
      setFestive(!state.festive);
    });
    els.soundToggle.addEventListener('click', () => {
      unlockAudio();
      setSound(!state.soundEnabled);
    });
    els.rotateToggle.addEventListener('click', togglePause);

    els.modalClose.addEventListener('click', closeDetail);
    els.modal.addEventListener('click', (event) => {
      if (event.target.closest('[data-close="true"]')) closeDetail();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.loginModalOpen) {
        closeLoginModal();
        return;
      }
      if (event.key === 'Escape' && state.modalOpen) {
        closeDetail();
        return;
      }
      if (state.modalOpen) return;
      if (event.target.closest('button, a, input, textarea, select, [role="button"], [contenteditable="true"]')) return;
      if (event.key === 'ArrowRight') goToPage(state.page + 1);
      if (event.key === 'ArrowLeft') goToPage(state.page - 1);
      if (event.key === ' ') {
        event.preventDefault();
        togglePause();
      }
    });

    window.addEventListener('hashchange', () => {
      activateFilter(filterFromHash(), { syncHash: false });
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const pages = pageCount();
        if (state.page > pages - 1) state.page = Math.max(0, pages - 1);
        renderBoard();
        resetRotation();
      }, 150);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        resetRotation();
        refreshAll();
      }
    });
  }

  function startTimers() {
    tickClock();
    window.setInterval(tickClock, 1000);
    window.setInterval(updateTimers, 1000);
    window.setInterval(rotationTick, 250);
    window.setInterval(() => loadSummary(), 15000);
    window.setInterval(() => { if (state.filter !== 'stats') loadTickets(); }, 10000);
    window.setInterval(() => loadPeopleStats(), 20000);
    window.setInterval(() => loadActivity(), 10000);
  }

  function init() {
    setFestive(readSetting(SETTINGS.festive, false), false);
    setSound(readSetting(SETTINGS.sound, true), false);
    bindEvents();
    updateTabs();
    updateBoardHint();
    state.filter = filterFromHash();
    if (window.location.hash !== `#${state.filter}`) {
      window.history.replaceState(null, '', `#${state.filter}`);
    }
    updateTabs();
    updateBoardHint();
    startTimers();
    resetRotation();
    loadAdmin();
    loadPeopleStats().catch(() => {});
    refreshAll();
  }

  init();
})();
