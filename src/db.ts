import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { startOfDay, workingDurationMs } from './time.js';
import type {
  AttachmentRow,
  AuthorRole,
  CommentKind,
  CommentRow,
  DashboardStats,
  EventRow,
  IdentityRow,
  Platform,
  StateRow,
  TicketDetail,
  TicketListItem,
  TicketRow,
  TicketStatus,
  UserRow,
} from './types.js';

let database: DatabaseSync | null = null;

function db(): DatabaseSync {
  if (!database) throw new Error('База данных ещё не инициализирована');
  return database;
}

export function initDb(filePath = config.dbPath): void {
  if (database) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  database = new DatabaseSync(filePath);
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA synchronous = NORMAL');
  database.exec('PRAGMA foreign_keys = ON');
  database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id     INTEGER PRIMARY KEY,
      name        TEXT NOT NULL,
      username    TEXT,
      is_admin    INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id         INTEGER NOT NULL,
      user_name       TEXT NOT NULL,
      user_username   TEXT,
      cabinet         TEXT NOT NULL,
      problem         TEXT NOT NULL,
      contact_phone   TEXT,
      status          TEXT NOT NULL DEFAULT 'new'
                      CHECK (status IN ('new', 'in_progress', 'closed')),
      assignee_id     INTEGER,
      assignee_name   TEXT,
      created_at      INTEGER NOT NULL,
      updated_at      INTEGER NOT NULL,
      taken_at        INTEGER,
      closed_at       INTEGER,
      closed_by_id    INTEGER,
      closed_by_name  TEXT,
      close_reason    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, created_at);

    CREATE TABLE IF NOT EXISTS comments (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id   INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      author_id   INTEGER,
      author_name TEXT NOT NULL,
      role        TEXT NOT NULL CHECK (role IN ('user', 'admin', 'system')),
      kind        TEXT NOT NULL DEFAULT 'message'
                  CHECK (kind IN ('message', 'resolution', 'status')),
      text        TEXT NOT NULL DEFAULT '',
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comments_ticket ON comments(ticket_id, created_at);

    CREATE TABLE IF NOT EXISTS attachments (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id       INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      comment_id      INTEGER REFERENCES comments(id) ON DELETE CASCADE,
      file_path       TEXT NOT NULL,
      mime            TEXT NOT NULL,
      size            INTEGER NOT NULL,
      max_token       TEXT,
      telegram_file_id TEXT,
      created_at      INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_ticket ON attachments(ticket_id);
    CREATE INDEX IF NOT EXISTS idx_attachments_comment ON attachments(comment_id);

    CREATE TABLE IF NOT EXISTS ticket_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id   INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      type        TEXT NOT NULL,
      actor_id    INTEGER,
      actor_name  TEXT NOT NULL,
      details     TEXT NOT NULL DEFAULT '',
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_ticket ON ticket_events(ticket_id, created_at);

    CREATE TABLE IF NOT EXISTS states (
      user_id    INTEGER PRIMARY KEY,
      state      TEXT NOT NULL,
      ticket_id  INTEGER,
      data       TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS identities (
      user_id     INTEGER PRIMARY KEY AUTOINCREMENT,
      platform    TEXT NOT NULL CHECK (platform IN ('max', 'telegram')),
      external_id TEXT NOT NULL,
      UNIQUE (platform, external_id)
    );
  `);

  ensureColumn('attachments', 'telegram_file_id', 'TEXT');
  ensureColumn('tickets', 'contact_phone', 'TEXT');

  // Базы, созданные до появления Telegram, хранят в users.user_id внешний ID MAX.
  // Сохраняем эти значения как внутренние ID и заводим для них identity-записи.
  database.exec(`
    INSERT OR IGNORE INTO identities (user_id, platform, external_id)
    SELECT user_id, 'max', CAST(user_id AS TEXT) FROM users
  `);
}

function ensureColumn(table: string, column: string, definition: string): void {
  const columns = db()
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  if (columns.some((item) => item.name === column)) return;
  db().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function closeDb(): void {
  if (database) {
    database.close();
    database = null;
  }
}

function tx<T>(fn: () => T): T {
  const connection = db();
  connection.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    connection.exec('COMMIT');
    return result;
  } catch (error) {
    connection.exec('ROLLBACK');
    throw error;
  }
}

export function upsertUser(input: {
  userId: number;
  name: string;
  username?: string | null;
  isAdmin: boolean;
}): void {
  const now = Date.now();
  db()
    .prepare(
      `INSERT INTO users (user_id, name, username, is_admin, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         name = excluded.name,
         username = excluded.username,
         is_admin = excluded.is_admin,
         last_seen_at = excluded.last_seen_at`,
    )
    .run(input.userId, input.name, input.username ?? null, input.isAdmin ? 1 : 0, now, now);
}

export function getUser(userId: number): UserRow | null {
  return (db().prepare('SELECT * FROM users WHERE user_id = ?').get(userId) as UserRow | undefined) ?? null;
}

// Внешние ID MAX/Telegram не совпадают с внутренним user_id в users.
export function getUserByExternal(platform: Platform, externalId: number | string): UserRow | null {
  return (db()
    .prepare(
      `SELECT u.* FROM identities i
       JOIN users u ON u.user_id = i.user_id
       WHERE i.platform = ? AND i.external_id = ?`,
    )
    .get(platform, String(externalId)) as UserRow | undefined) ?? null;
}

export function getIdentity(userId: number): IdentityRow | null {
  return (db().prepare('SELECT * FROM identities WHERE user_id = ?').get(userId) as IdentityRow | undefined) ?? null;
}

export function resolveUser(platform: Platform, externalId: number | string): number {
  const external = String(externalId);
  const existing = db()
    .prepare('SELECT user_id FROM identities WHERE platform = ? AND external_id = ?')
    .get(platform, external) as { user_id: number } | undefined;
  if (existing) return existing.user_id;

  const result = db()
    .prepare('INSERT INTO identities (platform, external_id) VALUES (?, ?)')
    .run(platform, external);
  return Number(result.lastInsertRowid);
}

export function getTicket(id: number): TicketRow | null {
  return (db().prepare('SELECT * FROM tickets WHERE id = ?').get(id) as TicketRow | undefined) ?? null;
}

export function createTicket(input: {
  userId: number;
  userName: string;
  userUsername?: string | null;
  cabinet: string;
  problem: string;
  contactPhone: string;
  photos: Array<{ filePath: string; mime: string; size: number }>;
}): TicketRow {
  const now = Date.now();
  return tx(() => {
    const result = db()
      .prepare(
        `INSERT INTO tickets
           (user_id, user_name, user_username, cabinet, problem, contact_phone, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
      )
      .run(
        input.userId,
        input.userName,
        input.userUsername ?? null,
        input.cabinet,
        input.problem,
        input.contactPhone,
        now,
        now,
      );

    const ticketId = Number(result.lastInsertRowid);
    for (const photo of input.photos) {
      db()
        .prepare(
          `INSERT INTO attachments (ticket_id, comment_id, file_path, mime, size, created_at)
           VALUES (?, NULL, ?, ?, ?, ?)`,
        )
        .run(ticketId, photo.filePath, photo.mime, photo.size, now);
    }
    addEvent(ticketId, 'created', input.userId, input.userName, 'Заявка создана');
    return getTicket(ticketId)!;
  });
}

export function updateTicketFields(id: number, fields: { cabinet?: string; problem?: string; contactPhone?: string }): TicketRow | null {
  const ticket = getTicket(id);
  if (!ticket) return null;
  const now = Date.now();
  tx(() => {
    if (fields.cabinet !== undefined) {
      db().prepare('UPDATE tickets SET cabinet = ?, updated_at = ? WHERE id = ?').run(fields.cabinet, now, id);
    }
    if (fields.problem !== undefined) {
      db().prepare('UPDATE tickets SET problem = ?, updated_at = ? WHERE id = ?').run(fields.problem, now, id);
    }
    if (fields.contactPhone !== undefined) {
      db().prepare('UPDATE tickets SET contact_phone = ?, updated_at = ? WHERE id = ?').run(fields.contactPhone, now, id);
    }
  });
  return getTicket(id);
}

export function listUsersByExternalIds(platform: Platform, externalIds: number[]): Map<string, UserRow> {
  const unique = [...new Set(externalIds.map(String))];
  if (unique.length === 0) return new Map();
  const placeholders = unique.map(() => '?').join(',');
  const rows = db()
    .prepare(
      `SELECT i.external_id AS external_id, u.*
       FROM identities i
       JOIN users u ON u.user_id = i.user_id
       WHERE i.platform = ? AND i.external_id IN (${placeholders})`,
    )
    .all(platform, ...unique) as unknown as Array<UserRow & { external_id: string }>;
  const result = new Map<string, UserRow>();
  for (const row of rows) {
    const { external_id, ...user } = row;
    result.set(external_id, user);
  }
  return result;
}

export function assignTicket(
  id: number,
  assigneeId: number,
  assigneeName: string,
  actorId: number,
  actorName: string,
): TicketRow | null {
  const ticket = getTicket(id);
  if (!ticket || ticket.status === 'closed') return null;
  const now = Date.now();
  tx(() => {
    db()
      .prepare(
        `UPDATE tickets
         SET assignee_id = ?,
             assignee_name = ?,
             status = CASE WHEN status = 'new' THEN 'in_progress' ELSE status END,
             taken_at = CASE WHEN taken_at IS NULL THEN ? ELSE taken_at END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(assigneeId, assigneeName, now, now, id);
    addEvent(id, 'taken', actorId, actorName, `Назначен исполнитель: ${assigneeName}`);
    addCommentInternal(
      id,
      actorId,
      actorName,
      'system',
      'status',
      `${actorName} назначил(а) исполнителя: ${assigneeName}`,
      [],
    );
  });
  return getTicket(id);
}

export function adminSetTicketStatus(
  id: number,
  status: TicketStatus,
  adminId: number,
  adminName: string,
): TicketRow | null {
  const ticket = getTicket(id);
  if (!ticket) return null;
  if (ticket.status === status) return ticket;
  const now = Date.now();
  tx(() => {
    if (status === 'new') {
      db()
        .prepare(
          `UPDATE tickets SET status='new', assignee_id=NULL, assignee_name=NULL, taken_at=NULL,
           closed_at=NULL, closed_by_id=NULL, closed_by_name=NULL, close_reason=NULL, updated_at=? WHERE id=?`,
        )
        .run(now, id);
      addEvent(id, 'reopened', adminId, adminName, 'Статус изменён на «Новая» (веб)');
    } else if (status === 'in_progress') {
      db()
        .prepare(
          `UPDATE tickets SET status='in_progress', assignee_id=COALESCE(assignee_id, ?), assignee_name=COALESCE(assignee_name, ?),
           taken_at=COALESCE(taken_at, ?), closed_at=NULL, closed_by_id=NULL, closed_by_name=NULL, close_reason=NULL, updated_at=? WHERE id=?`,
        )
        .run(adminId, adminName, now, now, id);
      addEvent(id, 'taken', adminId, adminName, 'Статус изменён на «В работе» (веб)');
    } else {
      db()
        .prepare(
          `UPDATE tickets SET status='closed', closed_at=COALESCE(closed_at, ?), closed_by_id=?, closed_by_name=?, updated_at=? WHERE id=?`,
        )
        .run(now, adminId, adminName, now, id);
      addEvent(id, 'closed', adminId, adminName, 'Закрыто из веб-панели');
    }
  });
  return getTicket(id);
}

export function takeTicket(id: number, adminId: number, adminName: string): TicketRow | null {
  const ticket = getTicket(id);
  if (!ticket || ticket.status === 'closed') return null;
  const now = Date.now();
  tx(() => {
    db()
      .prepare(
        `UPDATE tickets
         SET status = 'in_progress',
             assignee_id = ?,
             assignee_name = ?,
             taken_at = COALESCE(taken_at, ?),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(adminId, adminName, now, now, id);
    addEvent(id, 'taken', adminId, adminName, `Взял(а) в работу`);
    addCommentInternal(id, adminId, adminName, 'system', 'status', `${adminName} взял(а) заявку в работу`, []);
  });
  return getTicket(id);
}

export function closeTicket(
  id: number,
  byId: number,
  byName: string,
  reason: string | null,
): TicketRow | null {
  const ticket = getTicket(id);
  if (!ticket || ticket.status === 'closed') return null;
  const now = Date.now();
  tx(() => {
    db()
      .prepare(
        `UPDATE tickets
         SET status = 'closed',
             closed_at = ?,
             closed_by_id = ?,
             closed_by_name = ?,
             close_reason = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(now, byId, byName, reason, now, id);
    addEvent(id, 'closed', byId, byName, reason ? `Закрыл(а): ${reason}` : 'Закрыл(а) заявку');
  });
  return getTicket(id);
}

export function reopenTicket(id: number, adminId: number, adminName: string): TicketRow | null {
  const ticket = getTicket(id);
  if (!ticket || ticket.status !== 'closed') return null;
  const now = Date.now();
  tx(() => {
    db()
      .prepare(
        `UPDATE tickets
         SET status = 'in_progress',
             closed_at = NULL,
             closed_by_id = NULL,
             closed_by_name = NULL,
             close_reason = NULL,
             assignee_id = COALESCE(assignee_id, ?),
             assignee_name = COALESCE(assignee_name, ?),
             taken_at = COALESCE(taken_at, ?),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(adminId, adminName, now, now, id);
    addEvent(id, 'reopened', adminId, adminName, 'Заявка возвращена в работу');
    addCommentInternal(id, adminId, adminName, 'system', 'status', `${adminName} вернул(а) заявку в работу`, []);
  });
  return getTicket(id);
}

export function addEvent(
  ticketId: number,
  type: string,
  actorId: number | null,
  actorName: string,
  details: string,
): void {
  db()
    .prepare(
      `INSERT INTO ticket_events (ticket_id, type, actor_id, actor_name, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(ticketId, type, actorId, actorName, details, Date.now());
}

function addCommentInternal(
  ticketId: number,
  authorId: number | null,
  authorName: string,
  role: AuthorRole,
  kind: CommentKind,
  text: string,
  photos: Array<{ filePath: string; mime: string; size: number }>,
): CommentRow {
  const now = Date.now();
  const result = db()
    .prepare(
      `INSERT INTO comments (ticket_id, author_id, author_name, role, kind, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(ticketId, authorId, authorName, role, kind, text, now);
  const commentId = Number(result.lastInsertRowid);
  for (const photo of photos) {
    db()
      .prepare(
        `INSERT INTO attachments (ticket_id, comment_id, file_path, mime, size, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(ticketId, commentId, photo.filePath, photo.mime, photo.size, now);
  }
  db().prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(now, ticketId);
  return db().prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as unknown as CommentRow;
}

export function addComment(input: {
  ticketId: number;
  authorId: number | null;
  authorName: string;
  role: AuthorRole;
  kind?: CommentKind;
  text: string;
  photos?: Array<{ filePath: string; mime: string; size: number }>;
}): CommentRow {
  return tx(() =>
    addCommentInternal(
      input.ticketId,
      input.authorId,
      input.authorName,
      input.role,
      input.kind ?? 'message',
      input.text,
      input.photos ?? [],
    ),
  );
}

export function getComments(ticketId: number): CommentRow[] {
  return db()
    .prepare('SELECT * FROM comments WHERE ticket_id = ? ORDER BY created_at ASC, id ASC')
    .all(ticketId) as unknown as CommentRow[];
}

export function getEvents(ticketId: number): EventRow[] {
  return db()
    .prepare('SELECT * FROM ticket_events WHERE ticket_id = ? ORDER BY created_at ASC, id ASC')
    .all(ticketId) as unknown as EventRow[];
}

export function getAttachments(ticketId: number): AttachmentRow[] {
  return db()
    .prepare('SELECT * FROM attachments WHERE ticket_id = ? ORDER BY created_at ASC, id ASC')
    .all(ticketId) as unknown as AttachmentRow[];
}

export function getAttachment(id: number): AttachmentRow | null {
  return (db().prepare('SELECT * FROM attachments WHERE id = ?').get(id) as AttachmentRow | undefined) ?? null;
}

export function getTicketDetail(id: number): TicketDetail | null {
  const ticket = getTicket(id);
  if (!ticket) return null;
  const photos = getAttachments(id);
  const comments = getComments(id);
  const commentPhotos: Record<number, AttachmentRow[]> = {};
  for (const photo of photos) {
    if (photo.comment_id == null) continue;
    (commentPhotos[photo.comment_id] ??= []).push(photo);
  }
  return {
    ...ticket,
    photos: photos.filter((photo) => photo.comment_id == null),
    comments,
    comment_photos: commentPhotos,
    events: getEvents(id),
    author_identity: getIdentity(ticket.user_id),
  };
}

export function setAttachmentToken(id: number, token: string): void {
  db().prepare('UPDATE attachments SET max_token = ? WHERE id = ?').run(token, id);
}

export function setAttachmentTelegramFileId(id: number, fileId: string): void {
  db().prepare('UPDATE attachments SET telegram_file_id = ? WHERE id = ?').run(fileId, id);
}

type ListFilter = {
  status?: TicketStatus | 'active' | 'all';
  userId?: number;
  assigneeId?: number | 'none';
  query?: string;
  limit?: number;
  offset?: number;
};

function buildListWhere(filter: ListFilter): { where: string; params: Array<string | number> } {
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filter.userId != null) {
    clauses.push('t.user_id = ?');
    params.push(filter.userId);
  }

  if (filter.status === 'active') {
    clauses.push("t.status <> 'closed'");
  } else if (filter.status && filter.status !== 'all') {
    clauses.push('t.status = ?');
    params.push(filter.status);
  }

  if (filter.assigneeId === 'none') {
    clauses.push('t.assignee_id IS NULL');
  } else if (typeof filter.assigneeId === 'number' && Number.isSafeInteger(filter.assigneeId) && filter.assigneeId > 0) {
    clauses.push('t.assignee_id = ?');
    params.push(filter.assigneeId);
  }

  const query = filter.query?.trim();
  if (query) {
    const searchParts = [`t.cabinet LIKE ?`, `t.problem LIKE ?`, `t.user_name LIKE ?`];
    const like = `%${query}%`;
    params.push(like, like, like);
    const numeric = query.replace(/[^\d]/g, '');
    if (numeric && numeric.length <= 9) {
      searchParts.push('t.id = ?');
      params.push(Number.parseInt(numeric, 10));
    }
    clauses.push(`(${searchParts.join(' OR ')})`);
  }

  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

export function listTickets(filter: ListFilter = {}): TicketListItem[] {
  const { where, params } = buildListWhere(filter);
  const limit = Math.max(1, Math.min(500, filter.limit ?? 100));
  const offset = Math.max(0, filter.offset ?? 0);
  const order =
    filter.status === 'closed'
      ? 'ORDER BY t.closed_at DESC, t.id DESC'
      : filter.status === 'all'
        ? 'ORDER BY (t.status = \'closed\') ASC, t.created_at DESC'
        : 'ORDER BY (t.status = \'new\') DESC, t.created_at ASC';

  return db()
    .prepare(
      `SELECT t.*,
         (SELECT COUNT(*) FROM attachments a WHERE a.ticket_id = t.id) AS photo_count,
         (SELECT a.id FROM attachments a WHERE a.ticket_id = t.id ORDER BY a.id ASC LIMIT 1) AS cover_photo_id,
         (SELECT c.text FROM comments c WHERE c.ticket_id = t.id AND c.text <> '' ORDER BY c.id DESC LIMIT 1) AS last_comment
       FROM tickets t
       ${where}
       ${order}
       LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as unknown as TicketListItem[];
}

export function countTickets(filter: ListFilter = {}): number {
  const { where, params } = buildListWhere(filter);
  const row = db().prepare(`SELECT COUNT(*) AS count FROM tickets t ${where}`).get(...params) as
    | { count: number }
    | undefined;
  return row?.count ?? 0;
}

export function getUserTickets(userId: number, limit = 10, offset = 0): TicketListItem[] {
  return listTickets({ userId, status: 'all', limit, offset });
}

export function getUserTicketCount(userId: number): number {
  return countTickets({ userId });
}

export function getStats(): DashboardStats {
  const connection = db();
  const counts = connection
    .prepare('SELECT status, COUNT(*) AS count FROM tickets GROUP BY status')
    .all() as Array<{ status: TicketStatus; count: number }>;

  const byStatus: Record<TicketStatus, number> = { new: 0, in_progress: 0, closed: 0 };
  for (const row of counts) byStatus[row.status] = row.count;

  const start = startOfDay(Date.now());
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  const closedToday = connection
    .prepare("SELECT COUNT(*) AS count FROM tickets WHERE status = 'closed' AND closed_at >= ?")
    .get(start) as { count: number } | undefined;

  // Среднее время решения считаем только по рабочему времени (пн-пт 09:00-17:00).
  const closedWeek = connection
    .prepare(
      "SELECT created_at, closed_at FROM tickets WHERE status = 'closed' AND closed_at >= ? AND closed_at IS NOT NULL",
    )
    .all(weekAgo) as Array<{ created_at: number; closed_at: number }>;
  let avgResolutionMs: number | null = null;
  if (closedWeek.length > 0) {
    const total = closedWeek.reduce(
      (sum, row) => sum + workingDurationMs(row.created_at, row.closed_at),
      0,
    );
    avgResolutionMs = Math.round(total / closedWeek.length);
  }

  const oldest = connection
    .prepare("SELECT MIN(created_at) AS value FROM tickets WHERE status = 'new'")
    .get() as { value: number | null } | undefined;

  return {
    newCount: byStatus.new,
    inProgressCount: byStatus.in_progress,
    closedToday: closedToday?.count ?? 0,
    activeCount: byStatus.new + byStatus.in_progress,
    avgResolutionMs,
    oldestWaitingMs: oldest?.value == null ? null : Date.now() - oldest.value,
  };
}

export function setState(userId: number, state: string, ticketId: number | null = null, data: object = {}): void {
  db()
    .prepare(
      `INSERT INTO states (user_id, state, ticket_id, data, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         state = excluded.state,
         ticket_id = excluded.ticket_id,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .run(userId, state, ticketId, JSON.stringify(data), Date.now());
}

const STATE_TTL_MS = 60 * 60 * 1000;

export function getState(userId: number): StateRow | null {
  const row = db().prepare('SELECT * FROM states WHERE user_id = ?').get(userId) as StateRow | undefined;
  if (!row) return null;
  if (Date.now() - row.updated_at > STATE_TTL_MS) {
    clearState(userId);
    return null;
  }
  return row;
}

export function clearState(userId: number): void {
  db().prepare('DELETE FROM states WHERE user_id = ?').run(userId);
}

export function getMeta(key: string): string | null {
  const row = db().prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  db()
    .prepare(
      `INSERT INTO meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

/** События создания и закрытия заявок — используются табло для звуковых оповещений. */
export function listActivityEvents(afterId: number, limit = 50): EventRow[] {
  const safeLimit = Math.max(1, Math.min(200, limit));
  return db()
    .prepare(
      `SELECT id, ticket_id, type, actor_id, actor_name, details, created_at
       FROM ticket_events
       WHERE id > ? AND type IN ('created', 'closed')
       ORDER BY id ASC
       LIMIT ?`,
    )
    .all(afterId, safeLimit) as unknown as EventRow[];
}

export function latestActivityEventId(): number {
  const row = db()
    .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM ticket_events WHERE type IN ('created', 'closed')")
    .get() as { id: number } | undefined;
  return row?.id ?? 0;
}



export type PersonStatsRow = {
  assignee_id: number;
  assignee_name: string;
  active_count: number;
  in_progress_count: number;
  closed_count: number;
  closed_today: number;
  avg_resolution_ms: number | null;
  last_closed_at: number | null;
};

export function getPeopleStats(): PersonStatsRow[] {
  const connection = db();
  const start = startOfDay(Date.now());
  const rows = connection
    .prepare(
      `SELECT
          t.assignee_id,
          COALESCE(MAX(t.assignee_name), 'Без имени') AS assignee_name,
          SUM(CASE WHEN t.status <> 'closed' THEN 1 ELSE 0 END) AS active_count,
          SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count,
          SUM(CASE WHEN t.status = 'closed' THEN 1 ELSE 0 END) AS closed_count,
          SUM(CASE WHEN t.status = 'closed' AND t.closed_at >= ? THEN 1 ELSE 0 END) AS closed_today,
          MAX(CASE WHEN t.status = 'closed' THEN t.closed_at ELSE NULL END) AS last_closed_at
        FROM tickets t
        WHERE t.assignee_id IS NOT NULL
        GROUP BY t.assignee_id
        ORDER BY closed_count DESC, active_count DESC, assignee_name COLLATE NOCASE ASC`,
    )
    .all(start) as Array<{
    assignee_id: number;
    assignee_name: string;
    active_count: number;
    in_progress_count: number;
    closed_count: number;
    closed_today: number;
    last_closed_at: number | null;
  }>;

  const closedRows = connection
    .prepare(
      `SELECT assignee_id, created_at, closed_at
       FROM tickets
       WHERE status = 'closed' AND assignee_id IS NOT NULL AND closed_at IS NOT NULL`,
    )
    .all() as Array<{ assignee_id: number; created_at: number; closed_at: number }>;

  const avgMap = new Map<number, { total: number; count: number }>();
  for (const row of closedRows) {
    const ms = workingDurationMs(row.created_at, row.closed_at);
    const cur = avgMap.get(row.assignee_id) ?? { total: 0, count: 0 };
    cur.total += ms;
    cur.count += 1;
    avgMap.set(row.assignee_id, cur);
  }

  return rows.map((row) => {
    const avg = avgMap.get(row.assignee_id);
    return {
      assignee_id: row.assignee_id,
      assignee_name: row.assignee_name,
      active_count: Number(row.active_count) || 0,
      in_progress_count: Number(row.in_progress_count) || 0,
      closed_count: Number(row.closed_count) || 0,
      closed_today: Number(row.closed_today) || 0,
      avg_resolution_ms: avg && avg.count > 0 ? Math.round(avg.total / avg.count) : null,
      last_closed_at: row.last_closed_at == null ? null : Number(row.last_closed_at),
    };
  });
}
export function getAdminIdsFromTickets(): number[] {
  return (db()
    .prepare("SELECT DISTINCT assignee_id AS id FROM tickets WHERE assignee_id IS NOT NULL")
    .all() as Array<{ id: number }>).map((row) => row.id);
}

export function deleteTicket(id: number): boolean {
  const ticket = getTicket(id);
  if (!ticket) return false;
  const photos = getAttachments(id);
  tx(() => {
    db().prepare('DELETE FROM tickets WHERE id = ?').run(id);
  });
  // remove files best-effort
  for (const photo of photos) {
    try {
      const abs = path.isAbsolute(photo.file_path)
        ? photo.file_path
        : path.resolve(config.root, photo.file_path);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {
      // ignore
    }
  }
  return true;
}
