import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config, isAdmin } from './config.js';
import * as store from './db.js';
import { absoluteMediaPath } from './media.js';
import { ticketNumber } from './time.js';
import { STATUS_META } from './types.js';
import type { AttachmentRow, CommentRow, TicketListItem, TicketStatus } from './types.js';

const publicDir = path.resolve(config.root, 'public');
const tvPublicDir = path.resolve(config.root, 'public-tv');
const tvNewYearPublicDir = path.resolve(config.root, 'public-tv-newyear');
const SESSION_COOKIE = 'itdesk_session';

type SessionPayload = { uid: number; name: string; exp: number };

function passwordMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sign(value: string): string {
  return crypto.createHmac('sha256', config.webAdmin.sessionSecret || 'itdesk').update(value).digest('base64url');
}

function makeSession(uid: number, name: string): string {
  const payload: SessionPayload = { uid, name, exp: Date.now() + config.webAdmin.sessionTtlMs };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body)}`;
}

function readSession(req: express.Request): SessionPayload | null {
  const header = req.headers.cookie ?? '';
  const match = header.match(/(?:^|;\s*)itdesk_session=([^;]+)/);
  if (!match) return null;
  const raw = decodeURIComponent(match[1]);
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload || typeof payload.uid !== 'number' || typeof payload.exp !== 'number') return null;
    if (payload.exp < Date.now()) return null;
    if (!isAdmin('max', payload.uid)) return null;
    return payload;
  } catch {
    return null;
  }
}

function setSessionCookie(res: express.Response, value: string | null): void {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (value) {
    const maxAge = Math.floor(config.webAdmin.sessionTtlMs / 1000);
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(value)}; ${attrs.join('; ')}; Max-Age=${maxAge}`);
  } else {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; ${attrs.join('; ')}; Max-Age=0`);
  }
}

function requireWebAdmin(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: 'Нужен вход администратора' });
    return;
  }
  (req as any).webAdmin = session;
  next();
}

function basicAuth(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!config.dashboard.password) {
    next();
    return;
  }

  // allow auth/media/api endpoints to be reachable (session protects admin actions)
  if (req.path.startsWith('/api/admin/')) {
    next();
    return;
  }

  const header = req.headers.authorization ?? '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    const password = separator >= 0 ? decoded.slice(separator + 1) : '';
    if (passwordMatches(password, config.dashboard.password)) {
      next();
      return;
    }
  }

  res.setHeader('WWW-Authenticate', 'Basic realm="IT Dashboard", charset="UTF-8"');
  res.status(401).send('Требуется авторизация.');
}

function photoDto(attachment: AttachmentRow) {
  return {
    id: attachment.id,
    url: `/media/${attachment.id}`,
    mime: attachment.mime,
    size: attachment.size,
  };
}

function commentDto(comment: CommentRow, photos: AttachmentRow[]) {
  return {
    id: comment.id,
    authorId: comment.author_id,
    authorName: comment.author_name,
    role: comment.role,
    kind: comment.kind,
    text: comment.text,
    createdAt: comment.created_at,
    photos: photos.map(photoDto),
  };
}

function ticketDto(ticket: TicketListItem) {
  return {
    id: ticket.id,
    number: ticketNumber(ticket.id),
    cabinet: ticket.cabinet,
    problem: ticket.problem,
    contactPhone: ticket.contact_phone ?? null,
    status: ticket.status,
    statusLabel: STATUS_META[ticket.status].label,
    statusColor: STATUS_META[ticket.status].color,
    author: { id: ticket.user_id, name: ticket.user_name },
    assignee: ticket.assignee_id
      ? {
          id: ticket.assignee_id,
          name: ticket.assignee_name ?? 'IT-отдел',
          maxId: store.getIdentity(ticket.assignee_id)?.external_id ?? null,
        }
      : null,
    createdAt: ticket.created_at,
    updatedAt: ticket.updated_at,
    takenAt: ticket.taken_at,
    closedAt: ticket.closed_at,
    closeReason: ticket.close_reason,
    photoCount: ticket.photo_count,
    coverPhotoId: ticket.cover_photo_id,
    lastComment: ticket.last_comment,
  };
}

function summaryDto() {
  const stats = store.getStats();
  return {
    ...stats,
    meta: {
      title: config.dashboard.title,
      subtitle: config.dashboard.subtitle,
      pageSize: config.dashboard.pageSize,
      rotateMs: config.dashboard.rotateMs,
      timezone: config.timezone,
    },
    generatedAt: Date.now(),
  };
}

function parseTicketId(raw: unknown): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const id = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return id;
}

function cleanText(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

// Посещения в веб-панели авторизуются по MAX ID, а в БД заявки хранят внутренний user_id.
function adminName(externalId: number): string {
  const user = store.getUserByExternal('max', externalId);
  return (user?.name || '').trim() || `ID ${externalId}`;
}

function adminInternalId(externalId: number): number {
  return store.getUserByExternal('max', externalId)?.user_id ?? store.resolveUser('max', externalId);
}

/* ── Звуки новых и закрытых заявок ───────────────────────────────────── */

const DEFAULT_SOUND = 'default';
type SoundKind = 'new' | 'close';
const SOUND_META_KEYS: Record<SoundKind, string> = {
  new: 'alert_sound',
  close: 'close_sound',
};

function parseSoundKind(value: unknown): SoundKind {
  return value === 'close' ? 'close' : 'new';
}

function isSoundFileName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.mp3$/i.test(name);
}

function soundFilePath(name: string): string | null {
  if (!isSoundFileName(name)) return null;
  const filePath = path.join(config.soundsDir, name);
  if (path.dirname(filePath) !== config.soundsDir) return null;
  return filePath;
}

function listSoundNames(): string[] {
  try {
    return fs
      .readdirSync(config.soundsDir)
      .filter((name) => isSoundFileName(name))
      .sort((a, b) => a.localeCompare(b, 'ru'));
  } catch {
    return [];
  }
}

function currentSoundName(kind: SoundKind = 'new'): string {
  const saved = (store.getMeta(SOUND_META_KEYS[kind]) ?? '').trim();
  if (!saved || saved === DEFAULT_SOUND) return DEFAULT_SOUND;
  const filePath = soundFilePath(saved);
  return filePath && fs.existsSync(filePath) ? saved : DEFAULT_SOUND;
}

function soundSelection() {
  const sounds = [
    { id: DEFAULT_SOUND, name: 'Стандартный' },
    ...listSoundNames().map((name) => ({ id: name, name })),
  ];
  return {
    current: currentSoundName('new'),
    closeCurrent: currentSoundName('close'),
    sounds,
  };
}

function registerCommon(app: express.Express): void {
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    next();
  });
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
}

function registerReadApi(app: express.Express): void {
  app.get('/api/summary', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(summaryDto());
  });

  app.get('/api/sounds', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(soundSelection());
  });

  app.get('/api/sounds/audio', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = currentSoundName(parseSoundKind(req.query.kind));
    const filePath = name === DEFAULT_SOUND ? null : soundFilePath(name);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Используется стандартный звук' });
      return;
    }
    res.type('audio/mpeg');
    res.sendFile(filePath);
  });

  app.get('/api/activity', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const afterId = Math.max(0, Number.parseInt(String(req.query.after ?? '0'), 10) || 0);
    const events = store.listActivityEvents(afterId, 50).map((event) => ({
      id: event.id,
      type: event.type,
      ticketId: event.ticket_id,
      createdAt: event.created_at,
    }));
    res.json({ events, lastId: store.latestActivityEventId() });
  });

  app.get('/api/tickets', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const statusRaw = String(req.query.status ?? 'active');
    const status =
      statusRaw === 'new' ||
      statusRaw === 'in_progress' ||
      statusRaw === 'closed' ||
      statusRaw === 'all' ||
      statusRaw === 'active'
        ? statusRaw
        : 'active';
    const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    const assigneeRaw = String(req.query.assignee ?? '').trim();
    const assigneeId = assigneeRaw === 'none'
      ? 'none'
      : (Number.isSafeInteger(Number.parseInt(assigneeRaw, 10)) && Number.parseInt(assigneeRaw, 10) > 0
        ? Number.parseInt(assigneeRaw, 10)
        : undefined);
    const limit = Math.max(1, Math.min(500, Number.parseInt(String(req.query.limit ?? '200'), 10) || 200));
    const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? '0'), 10) || 0);

    const tickets = store.listTickets({ status, query, assigneeId, limit, offset });
    const total = store.countTickets({ status, query, assigneeId });
    res.json({ tickets: tickets.map(ticketDto), total, serverTime: Date.now() });
  });

  app.get('/api/stats/people', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rows = store.getPeopleStats();
    const known = store.listUsersByExternalIds('max', Array.from(config.max.adminIds));
    const byInternal = new Map<number, string>();
    for (const user of known.values()) byInternal.set(user.user_id, user.name);
    const byId = new Map<number, any>();

    for (const row of rows) {
      byId.set(row.assignee_id, {
        id: row.assignee_id,
        name: byInternal.get(row.assignee_id) || row.assignee_name || ('ID ' + row.assignee_id),
        activeCount: row.active_count,
        inProgressCount: row.in_progress_count,
        closedCount: row.closed_count,
        closedToday: row.closed_today,
        avgResolutionMs: row.avg_resolution_ms,
        lastClosedAt: row.last_closed_at,
      });
    }

    // Добавляем админов из конфига, даже если у них пока нет заявок.
    for (const [externalId, user] of known.entries()) {
      if (byId.has(user.user_id)) continue;
      byId.set(user.user_id, {
        id: user.user_id,
        name: adminName(Number(externalId)) || user.name || ('ID ' + externalId),
        activeCount: 0,
        inProgressCount: 0,
        closedCount: 0,
        closedToday: 0,
        avgResolutionMs: null,
        lastClosedAt: null,
      });
    }

    const people = [...byId.values()].sort((a, b) => {
      if (b.closedCount !== a.closedCount) return b.closedCount - a.closedCount;
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      return String(a.name).localeCompare(String(b.name), 'ru');
    });
    res.json({ people, serverTime: Date.now() });
  });

  app.get('/api/tickets/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).json({ error: 'Неверный ID заявки' }); return; }
    const detail = store.getTicketDetail(id);
    if (!detail) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    res.json({
      ticket: ticketDto({ ...detail, photo_count: 0, cover_photo_id: null, last_comment: null }),
      photos: detail.photos.map(photoDto),
      comments: detail.comments
        .filter((comment) => comment.kind !== 'status')
        .map((comment) => commentDto(comment, detail.comment_photos[comment.id] ?? [])),
      events: detail.events.map((event) => ({
        id: event.id,
        type: event.type,
        actorName: event.actor_name,
        details: event.details,
        createdAt: event.created_at,
      })),
    });
  });

  app.get('/media/:id', (req, res) => {
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).end(); return; }
    const attachment = store.getAttachment(id);
    if (!attachment) { res.status(404).end(); return; }
    const filePath = absoluteMediaPath(attachment);
    if (!fs.existsSync(filePath)) { res.status(404).end(); return; }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.type(attachment.mime);
    res.sendFile(filePath);
  });
}

function registerAdminApi(app: express.Express): void {
  app.get('/api/admin/me', (req, res) => {
    const session = readSession(req);
    res.setHeader('Cache-Control', 'no-store');
    if (!session) {
      res.json({ authenticated: false, loginEnabled: Boolean(config.webAdmin.password) });
      return;
    }
    const name = adminName(session.uid);
    res.json({ authenticated: true, loginEnabled: Boolean(config.webAdmin.password), user: { id: session.uid, name } });
  });

  app.post('/api/admin/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const maxId = Number.parseInt(String(req.body?.maxId ?? ''), 10);
    const password = String(req.body?.password ?? '');
    if (!Number.isSafeInteger(maxId) || maxId <= 0 || !password) {
      res.status(400).json({ error: 'Укажите ID MAX и пароль' });
      return;
    }
    if (!config.webAdmin.password) {
      res.status(403).json({ error: 'Веб-вход не настроен (WEB_ADMIN_PASSWORD в .env)' });
      return;
    }
    if (!isAdmin('max', maxId) || !passwordMatches(password, config.webAdmin.password)) {
      res.status(401).json({ error: 'Неверный ID или пароль' });
      return;
    }
    const name = adminName(maxId);
    setSessionCookie(res, makeSession(maxId, name));
    res.json({ ok: true, user: { id: maxId, name } });
  });

  app.post('/api/admin/logout', (_req, res) => {
    setSessionCookie(res, null);
    res.json({ ok: true });
  });

  app.get('/api/admin/assignees', requireWebAdmin, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ids = [...config.max.adminIds];
    const users = store.listUsersByExternalIds('max', ids);
    const assignees = ids
      .map((id) => ({ id, name: adminName(id), known: users.has(String(id)) }))
      .sort((a, b) => Number(b.known) - Number(a.known) || a.name.localeCompare(b.name, 'ru') || a.id - b.id);
    res.json({ assignees });
  });

  app.post('/api/admin/sounds', requireWebAdmin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const kind = parseSoundKind(req.body?.kind);
    const name = String(req.body?.name ?? '').trim();
    if (name !== DEFAULT_SOUND && !soundFilePath(name)) {
      res.status(400).json({ error: 'Недопустимое имя файла. Разрешены латинские буквы, цифры и .mp3' });
      return;
    }
    if (name !== DEFAULT_SOUND && !fs.existsSync(soundFilePath(name)!)) {
      res.status(404).json({ error: 'Файл не найден. Нажмите «Обновить»' });
      return;
    }
    store.setMeta(SOUND_META_KEYS[kind], name === DEFAULT_SOUND ? '' : name);
    res.json({ ok: true, current: currentSoundName('new'), closeCurrent: currentSoundName('close') });
  });

  app.post(
    '/api/admin/sounds/upload',
    requireWebAdmin,
    express.raw({ type: () => true, limit: '12mb' }),
    (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawName = String(req.query.name ?? req.headers['x-file-name'] ?? '');
      let name = '';
      try {
        name = path.basename(decodeURIComponent(rawName));
      } catch {
        name = path.basename(rawName);
      }
      if (!isSoundFileName(name)) {
        res.status(400).json({ error: 'Имя файла должно заканчиваться на .mp3 и содержать только латинские буквы, цифры, дефис или подчёркивание' });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'Пустой файл' });
        return;
      }
      if (body.length > 12 * 1024 * 1024) {
        res.status(413).json({ error: 'Файл слишком большой (максимум 12 МБ)' });
        return;
      }
      fs.mkdirSync(config.soundsDir, { recursive: true });
      fs.writeFileSync(soundFilePath(name)!, body);
      res.json({ ok: true, name, current: currentSoundName('new'), closeCurrent: currentSoundName('close') });
    },
  );

  app.post('/api/admin/tickets/:id/assign', requireWebAdmin, (req, res) => {
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).json({ error: 'Неверный ID' }); return; }
    const assigneeId = Number.parseInt(String(req.body?.assigneeId ?? ''), 10);
    if (!Number.isSafeInteger(assigneeId) || assigneeId <= 0) {
      res.status(400).json({ error: 'Выберите исполнителя' });
      return;
    }
    if (!isAdmin('max', assigneeId)) {
      res.status(400).json({ error: 'Можно назначить только администратора MAX' });
      return;
    }
    const ticket = store.getTicket(id);
    if (!ticket) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    if (ticket.status === 'closed') { res.status(409).json({ error: 'Нельзя назначить исполнителя на закрытую заявку' }); return; }

    const assigneeName = adminName(assigneeId);
    const session = (req as any).webAdmin as SessionPayload;
    const actorId = adminInternalId(session.uid);
    const actorName = adminName(session.uid);
    const updated = store.assignTicket(id, adminInternalId(assigneeId), assigneeName, actorId, actorName);
    if (!updated) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    res.json({ ok: true, assignee: { id: assigneeId, name: assigneeName }, status: updated.status });
  });

  app.patch('/api/admin/tickets/:id', requireWebAdmin, (req, res) => {
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).json({ error: 'Неверный ID' }); return; }
    const cabinet = req.body?.cabinet !== undefined ? cleanText(req.body.cabinet, 160) : undefined;
    const problem = req.body?.problem !== undefined ? cleanText(req.body.problem, 4000) : undefined;
    const contactPhone = req.body?.contactPhone !== undefined ? cleanText(req.body.contactPhone, 40) : undefined;
    if (cabinet !== undefined && !cabinet) { res.status(400).json({ error: 'Кабинет не может быть пустым' }); return; }
    if (problem !== undefined && !problem) { res.status(400).json({ error: 'Описание не может быть пустым' }); return; }
    if (contactPhone !== undefined && contactPhone.replace(/\D/g, '').length < 5) {
      res.status(400).json({ error: 'Укажите корректный номер телефона' });
      return;
    }
    const updated = store.updateTicketFields(id, { cabinet, problem, contactPhone });
    if (!updated) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    const session = (req as any).webAdmin as SessionPayload;
    store.addEvent(id, 'updated', adminInternalId(session.uid), adminName(session.uid), 'Заявка отредактирована в веб-панели');
    res.json({ ok: true, ticket: { id: updated.id, cabinet: updated.cabinet, problem: updated.problem, contactPhone: updated.contact_phone ?? null } });
  });

  app.post('/api/admin/tickets/:id/status', requireWebAdmin, (req, res) => {
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).json({ error: 'Неверный ID' }); return; }
    const status = String(req.body?.status ?? '') as TicketStatus;
    if (!['new', 'in_progress', 'closed'].includes(status)) {
      res.status(400).json({ error: 'Неверный статус' });
      return;
    }
    const session = (req as any).webAdmin as SessionPayload;
    const updated = store.adminSetTicketStatus(id, status, adminInternalId(session.uid), adminName(session.uid));
    if (!updated) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    res.json({ ok: true, status: updated.status });
  });

  app.post('/api/admin/tickets/:id/comment', requireWebAdmin, (req, res) => {
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).json({ error: 'Неверный ID' }); return; }
    const text = cleanText(req.body?.text, 2000);
    if (!text) { res.status(400).json({ error: 'Комментарий не может быть пустым' }); return; }
    const ticket = store.getTicket(id);
    if (!ticket) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    const session = (req as any).webAdmin as SessionPayload;
    const actorId = adminInternalId(session.uid);
    const actorName = adminName(session.uid);
    const comment = store.addComment({
      ticketId: id,
      authorId: actorId,
      authorName: actorName,
      role: 'admin',
      kind: 'message',
      text,
      photos: [],
    });
    store.addEvent(id, 'commented', actorId, actorName, 'Комментарий из веб-панели');
    res.json({ ok: true, comment: { id: comment.id } });
  });

  app.delete('/api/admin/tickets/:id', requireWebAdmin, (req, res) => {
    const id = parseTicketId(req.params.id);
    if (!id) { res.status(400).json({ error: 'Неверный ID' }); return; }
    const ok = store.deleteTicket(id);
    if (!ok) { res.status(404).json({ error: 'Заявка не найдена' }); return; }
    res.json({ ok: true });
  });
}

export function createApp(): express.Express {
  const app = express();
  registerCommon(app);
  app.use(basicAuth);
  app.use('/api', express.json({ limit: '256kb' }));
  registerAdminApi(app);
  registerReadApi(app);
  app.use(express.static(publicDir, { index: 'index.html', maxAge: 0, etag: true }));
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Не найдено' }); });
  app.use((_req, res) => { res.status(404).send('Страница не найдена'); });
  return app;
}

export function createTvApp(staticDir: string = tvPublicDir): express.Express {
  const app = express();
  registerCommon(app);
  app.use((req, res, next) => {
    if (!config.dashboard.password) { next(); return; }
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const separator = decoded.indexOf(':');
      const password = separator >= 0 ? decoded.slice(separator + 1) : '';
      if (passwordMatches(password, config.dashboard.password)) { next(); return; }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="IT Dashboard", charset="UTF-8"');
    res.status(401).send('Требуется авторизация.');
  });
  registerReadApi(app);
  app.use(express.static(staticDir, { index: 'index.html', maxAge: 0, etag: true }));
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Не найдено' }); });
  app.use((_req, res) => { res.status(404).send('Страница не найдена'); });
  return app;
}

export type WebServers = { main: import('node:http').Server; tv: import('node:http').Server | null; tvNewYear: import('node:http').Server | null };

export function startWebServer(): Promise<WebServers> {
  const app = createApp();
  const tvApp = createTvApp(tvPublicDir);
  const tvNyApp = createTvApp(tvNewYearPublicDir);
  return new Promise((resolve, reject) => {
    const main = app.listen(config.port, config.host, () => {
      console.log(`[web] Табло доступно на http://localhost:${config.port} (${config.host})`);

      let tv: import('node:http').Server | null = null;
      if (config.tvPort && config.tvPort !== config.port) {
        const tvServer = tvApp.listen(config.tvPort, config.host, () => {
          console.log(`[web] TV-табло (только заявки) доступно на http://localhost:${config.tvPort} (${config.host})`);
        });
        tvServer.on('error', (err) => {
          console.error(`[web] Не удалось запустить TV-табло на порту ${config.tvPort}:`, err);
        });
        tv = tvServer;
      }

      let tvNewYear: import('node:http').Server | null = null;
      if (config.tvNewYearPort && config.tvNewYearPort !== config.port && config.tvNewYearPort !== config.tvPort) {
        const nyServer = tvNyApp.listen(config.tvNewYearPort, config.host, () => {
          console.log(`[web] TV-табло (новогоднее) доступно на http://localhost:${config.tvNewYearPort} (${config.host})`);
        });
        nyServer.on('error', (err) => {
          console.error(`[web] Не удалось запустить новогоднее TV-табло на порту ${config.tvNewYearPort}:`, err);
        });
        tvNewYear = nyServer;
      }

      resolve({ main, tv, tvNewYear });
    });
    main.on('error', reject);
  });
}
