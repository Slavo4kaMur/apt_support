import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, ensureDataDirs } from '../src/config.js';
import { closeDb, initDb } from '../src/db.js';

const force = process.argv.includes('--force');

ensureDataDirs();
initDb();
closeDb();

const db = new DatabaseSync(config.dbPath);
const existing = (db.prepare('SELECT COUNT(*) AS count FROM tickets').get() as { count: number }).count;

if (existing > 0 && !force) {
  console.log(`В базе уже есть ${existing} заявок. Чтобы заменить демо-данные, запустите: npm run seed -- --force`);
  db.close();
  process.exit(0);
}

if (force) {
  db.exec('DELETE FROM ticket_events; DELETE FROM attachments; DELETE FROM comments; DELETE FROM tickets;');
}

const now = Date.now();
const minute = 60_000;
const hour = 60 * minute;

const admins = [
  { id: 900001, name: 'Пётр Смирнов' },
  { id: 900002, name: 'Анна Кузнецова' },
];

const users = [
  { id: 900101, name: 'Иван Петров' },
  { id: 900102, name: 'Мария Соколова' },
  { id: 900103, name: 'Алексей Морозов' },
  { id: 900104, name: 'Ольга Волкова' },
];

for (const admin of admins) {
  db.prepare(
    'INSERT OR REPLACE INTO users (user_id, name, username, is_admin, created_at, last_seen_at) VALUES (?, ?, NULL, 1, ?, ?)',
  ).run(admin.id, admin.name, now, now);
  db.prepare(
    "INSERT OR REPLACE INTO identities (user_id, platform, external_id) VALUES (?, 'max', ?)",
  ).run(admin.id, String(admin.id));
}
for (const user of users) {
  db.prepare(
    'INSERT OR REPLACE INTO users (user_id, name, username, is_admin, created_at, last_seen_at) VALUES (?, ?, NULL, 0, ?, ?)',
  ).run(user.id, user.name, now, now);
  db.prepare(
    "INSERT OR REPLACE INTO identities (user_id, platform, external_id) VALUES (?, 'max', ?)",
  ).run(user.id, String(user.id));
}

type Seed = {
  userId: number;
  userName: string;
  cabinet: string;
  problem: string;
  status: 'new' | 'in_progress' | 'closed';
  createdAt: number;
  takenAt?: number;
  closedAt?: number;
  assignee?: { id: number; name: string };
  reason?: string;
  comments?: Array<{ role: 'user' | 'admin' | 'system'; author: string; text: string; at: number }>;
};

const seeds: Seed[] = [
  {
    userId: 900101,
    userName: 'Иван Петров',
    cabinet: '214',
    problem: 'Не включается монитор на рабочем месте. Индикатор питания не горит, кабель проверил.',
    status: 'new',
    createdAt: now - 8 * minute,
  },
  {
    userId: 900102,
    userName: 'Мария Соколова',
    cabinet: '108',
    problem: 'Закончился тонер в принтере HP LaserJet. Нужен новый картридж CF259A.',
    status: 'new',
    createdAt: now - 42 * minute,
  },
  {
    userId: 900103,
    userName: 'Алексей Морозов',
    cabinet: '3-12',
    problem: 'Не открывается общая папка отдела, пишет «Нет доступа к сетевому ресурсу».',
    status: 'new',
    createdAt: now - 2 * hour - 10 * minute,
  },
  {
    userId: 900104,
    userName: 'Ольга Волкова',
    cabinet: '305',
    problem: 'Ноутбук сильно шумит и греется, выключается во время работы.',
    status: 'in_progress',
    createdAt: now - 3 * hour,
    takenAt: now - 2 * hour - 20 * minute,
    assignee: admins[0],
    comments: [
      {
        role: 'admin',
        author: 'Пётр Смирнов',
        text: 'Взял в работу. Похоже на забитый кулер, посмотрю после обеда.',
        at: now - 2 * hour - 18 * minute,
      },
    ],
  },
  {
    userId: 900101,
    userName: 'Иван Петров',
    cabinet: '214',
    problem: 'Нужно подключить второй монитор к компьютеру и настроить расширение экрана.',
    status: 'in_progress',
    createdAt: now - 6 * hour,
    takenAt: now - 5 * hour,
    assignee: admins[1],
    comments: [
      {
        role: 'admin',
        author: 'Анна Кузнецова',
        text: 'Привезла кабель DisplayPort, подключаю.',
        at: now - 4 * hour - 30 * minute,
      },
      {
        role: 'user',
        author: 'Иван Петров',
        text: 'Спасибо, жду!',
        at: now - 4 * hour,
      },
    ],
  },
  {
    userId: 900103,
    userName: 'Алексей Морозов',
    cabinet: '3-12',
    problem: 'Не работает сканер в МФУ Kyocera, документы застревают.',
    status: 'in_progress',
    createdAt: now - 27 * hour,
    takenAt: now - 25 * hour,
    assignee: admins[0],
    comments: [
      {
        role: 'admin',
        author: 'Пётр Смирнов',
        text: 'Заказал новый ролик подачи, замена в течение дня.',
        at: now - 24 * hour,
      },
    ],
  },
  {
    userId: 900102,
    userName: 'Мария Соколова',
    cabinet: '108',
    problem: 'Забыла пароль от корпоративной почты.',
    status: 'closed',
    createdAt: now - 5 * hour,
    takenAt: now - 4 * hour - 55 * minute,
    closedAt: now - 4 * hour - 20 * minute,
    assignee: admins[1],
    reason: 'Пароль сброшен, новый выдан лично. Вход проверен.',
    comments: [
      {
        role: 'admin',
        author: 'Анна Кузнецова',
        text: 'Сбросила пароль, передала новый в руки.',
        at: now - 4 * hour - 25 * minute,
      },
      {
        role: 'user',
        author: 'Мария Соколова',
        text: 'Всё получилось, спасибо!',
        at: now - 4 * hour - 21 * minute,
      },
    ],
  },
  {
    userId: 900104,
    userName: 'Ольга Волкова',
    cabinet: '305',
    problem: 'Заменить картридж в принтере Brother, печать бледная.',
    status: 'closed',
    createdAt: now - 2 * 24 * hour,
    takenAt: now - 2 * 24 * hour + 40 * minute,
    closedAt: now - 2 * 24 * hour + 2 * hour,
    assignee: admins[0],
    reason: 'Картридж заменён, тестовая печать прошла успешно.',
  },
  {
    userId: 900101,
    userName: 'Иван Петров',
    cabinet: '214',
    problem: 'Не работала клавиатура после обновления Windows.',
    status: 'closed',
    createdAt: now - 3 * 24 * hour,
    takenAt: now - 3 * 24 * hour + 25 * minute,
    closedAt: now - 3 * 24 * hour + 70 * minute,
    assignee: admins[1],
    reason: 'Переустановлены драйверы, клавиатура работает.',
  },
];

const insertTicket = db.prepare(
  `INSERT INTO tickets
    (user_id, user_name, user_username, cabinet, problem, status, assignee_id, assignee_name,
     created_at, updated_at, taken_at, closed_at, closed_by_id, closed_by_name, close_reason)
   VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

const insertComment = db.prepare(
  `INSERT INTO comments (ticket_id, author_id, author_name, role, kind, text, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
);

const insertEvent = db.prepare(
  `INSERT INTO ticket_events (ticket_id, type, actor_id, actor_name, details, created_at)
   VALUES (?, ?, ?, ?, ?, ?)`,
);

for (const seed of seeds) {
  const result = insertTicket.run(
    seed.userId,
    seed.userName,
    seed.cabinet,
    seed.problem,
    seed.status,
    seed.assignee?.id ?? null,
    seed.assignee?.name ?? null,
    seed.createdAt,
    seed.closedAt ?? seed.takenAt ?? seed.createdAt,
    seed.takenAt ?? null,
    seed.closedAt ?? null,
    seed.closedAt ? (seed.assignee?.id ?? null) : null,
    seed.closedAt ? (seed.assignee?.name ?? null) : null,
    seed.reason ?? null,
  );
  const ticketId = Number(result.lastInsertRowid);
  insertEvent.run(ticketId, 'created', seed.userId, seed.userName, 'Заявка создана', seed.createdAt);
  if (seed.takenAt && seed.assignee) {
    insertEvent.run(
      ticketId,
      'taken',
      seed.assignee.id,
      seed.assignee.name,
      'Взял(а) в работу',
      seed.takenAt,
    );
  }
  if (seed.closedAt) {
    insertEvent.run(
      ticketId,
      'closed',
      seed.assignee?.id ?? null,
      seed.assignee?.name ?? 'ИТ-отдел',
      seed.reason ? `Закрыл(а): ${seed.reason}` : 'Закрыл(а) заявку',
      seed.closedAt,
    );
  }
  for (const comment of seed.comments ?? []) {
    insertComment.run(
      ticketId,
      comment.role === 'admin' ? (seed.assignee?.id ?? null) : comment.role === 'user' ? seed.userId : null,
      comment.author,
      comment.role,
      'message',
      comment.text,
      comment.at,
    );
  }
}

// Демо-фото для одной заявки, чтобы на табло было видно превью.
const demoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
  <rect width="640" height="420" fill="#182337"/>
  <rect x="90" y="70" width="460" height="250" rx="12" fill="#0e1626" stroke="#3d5a80" stroke-width="2"/>
  <rect x="115" y="95" width="410" height="180" rx="6" fill="#101c30"/>
  <circle cx="320" cy="185" r="36" fill="none" stroke="#f5b83d" stroke-width="4"/>
  <path d="M320 160v30M320 203v2" stroke="#f5b83d" stroke-width="6" stroke-linecap="round"/>
  <text x="320" y="305" text-anchor="middle" fill="#8fa8c8" font-family="Segoe UI, sans-serif" font-size="20">Демо-фото заявки</text>
</svg>`;

const demoFileName = 'demo-ticket-photo.svg';
const demoPath = path.join(config.uploadDir, demoFileName);
fs.writeFileSync(demoPath, demoSvg, 'utf8');

const firstTicket = db.prepare('SELECT id FROM tickets ORDER BY id ASC LIMIT 1').get() as
  | { id: number }
  | undefined;
if (firstTicket) {
  db.prepare(
    'INSERT INTO attachments (ticket_id, comment_id, file_path, mime, size, created_at) VALUES (?, NULL, ?, ?, ?, ?)',
  ).run(firstTicket.id, demoPath, 'image/svg+xml', Buffer.byteLength(demoSvg), now);
}

db.close();
console.log(`Добавлено ${seeds.length} демо-заявок. Откройте табло: http://localhost:${config.port}`);
console.log('Демо-данные не связаны с реальным ботом и нужны только для проверки интерфейса.');
