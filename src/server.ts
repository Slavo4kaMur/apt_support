import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import * as store from './db.js';
import { absoluteMediaPath } from './media.js';
import { ticketNumber } from './time.js';
import { STATUS_META } from './types.js';
import type { AttachmentRow, CommentRow, TicketListItem, TicketRow } from './types.js';

const publicDir = path.resolve(config.root, 'public');

function passwordMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function basicAuth(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!config.dashboard.password) {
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
  res.status(401).send('Требуется пароль администратора.');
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
    status: ticket.status,
    statusLabel: STATUS_META[ticket.status].label,
    statusColor: STATUS_META[ticket.status].color,
    author: { id: ticket.user_id, name: ticket.user_name },
    assignee: ticket.assignee_id
      ? { id: ticket.assignee_id, name: ticket.assignee_name ?? 'ИТ-отдел' }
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

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    next();
  });

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });

  app.use(basicAuth);
  app.use('/api', express.json({ limit: '256kb' }));

  app.get('/api/summary', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(summaryDto());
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
    const limit = Math.max(1, Math.min(500, Number.parseInt(String(req.query.limit ?? '200'), 10) || 200));
    const offset = Math.max(0, Number.parseInt(String(req.query.offset ?? '0'), 10) || 0);

    const tickets = store.listTickets({ status, query, limit, offset });
    const total = store.countTickets({ status, query });
    res.json({
      tickets: tickets.map(ticketDto),
      total,
      serverTime: Date.now(),
    });
  });

  app.get('/api/tickets/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Некорректный номер заявки' });
      return;
    }
    const detail = store.getTicketDetail(id);
    if (!detail) {
      res.status(404).json({ error: 'Заявка не найдена' });
      return;
    }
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
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).end();
      return;
    }
    const attachment = store.getAttachment(id);
    if (!attachment) {
      res.status(404).end();
      return;
    }
    const filePath = absoluteMediaPath(attachment);
    if (!fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.type(attachment.mime);
    res.sendFile(filePath);
  });

  app.use(
    express.static(publicDir, {
      index: 'index.html',
      maxAge: 0,
      etag: true,
    }),
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Не найдено' });
  });

  app.use((_req, res) => {
    res.status(404).send('Страница не найдена');
  });

  return app;
}

export function startWebServer(): Promise<import('node:http').Server> {
  const app = createApp();
  return new Promise((resolve, reject) => {
    const server = app.listen(config.port, config.host, () => {
      console.log(`[web] Табло доступно на http://localhost:${config.port} (${config.host})`);
      resolve(server);
    });
    server.on('error', reject);
  });
}
