import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/config.js';
import { ItDeskBot } from '../src/bot.js';
import {
  closeDb,
  createTicket,
  getIdentity,
  getStats,
  getTicket,
  getTicketDetail,
  initDb,
  listTickets,
  takeTicket,
  closeTicket,
  addComment,
} from '../src/db.js';
import { formatDuration, plural, startOfDay, ticketNumber } from '../src/time.js';
import type { SavedPhoto } from '../src/media.js';
import type { Platform } from '../src/types.js';
import type {
  BotEvent,
  BotTransport,
  IncomingPhoto,
  IncomingUser,
  SendOptions,
} from '../src/transport.js';

test('форматирование длительности', () => {
  assert.equal(formatDuration(10_000), 'только что');
  assert.equal(formatDuration(5 * 60_000), '5 мин');
  assert.equal(formatDuration(2 * 3_600_000 + 15 * 60_000), '2 ч 15 мин');
  assert.equal(formatDuration(26 * 3_600_000), '1 д 2 ч');
});

test('склонение русских слов', () => {
  assert.equal(plural(1, ['заявка', 'заявки', 'заявок']), 'заявка');
  assert.equal(plural(2, ['заявка', 'заявки', 'заявок']), 'заявки');
  assert.equal(plural(5, ['заявка', 'заявки', 'заявок']), 'заявок');
  assert.equal(plural(11, ['заявка', 'заявки', 'заявок']), 'заявок');
  assert.equal(plural(21, ['заявка', 'заявки', 'заявок']), 'заявка');
});

test('номер заявки', () => {
  assert.equal(ticketNumber(1), '#0001');
  assert.equal(ticketNumber(1234), '#1234');
});

test('начало дня не в будущем и длится 24 часа', () => {
  const now = Date.UTC(2026, 11, 3, 15, 30);
  const start = startOfDay(now);
  assert.ok(start <= now);
  assert.equal(new Date(start).getUTCHours(), 21); // 00:00 Europe/Moscow = 21:00 UTC
  assert.equal(startOfDay(now + 24 * 3_600_000) - start, 24 * 3_600_000);
});

test('жизненный цикл заявки', () => {
  initDb(':memory:');
  try {
    const ticket = createTicket({
      userId: 100,
      userName: 'Тестовый пользователь',
      cabinet: '214',
      problem: 'Не работает принтер',
      contactPhone: '+7 900 000-00-00',
      photos: [],
    });

    assert.equal(ticket.status, 'new');
    assert.equal(getTicket(ticket.id)?.cabinet, '214');

    const taken = takeTicket(ticket.id, 200, 'Администратор');
    assert.equal(taken?.status, 'in_progress');
    assert.equal(taken?.assignee_name, 'Администратор');
    assert.ok(taken?.taken_at);

    addComment({
      ticketId: ticket.id,
      authorId: 200,
      authorName: 'Администратор',
      role: 'admin',
      text: 'Заменил картридж',
    });

    const closed = closeTicket(ticket.id, 200, 'Администратор', 'Картридж заменён');
    assert.equal(closed?.status, 'closed');
    assert.equal(closed?.close_reason, 'Картридж заменён');

    const detail = getTicketDetail(ticket.id);
    assert.ok(detail);
    assert.ok(detail.comments.length >= 2);

    const stats = getStats();
    assert.equal(stats.closedToday, 1);
    assert.equal(stats.activeCount, 0);
    assert.ok(stats.avgResolutionMs !== null);
  } finally {
    closeDb();
  }
});

class FakeTransport implements BotTransport {
  readonly sent: Array<{ externalId: number; text: string; photos: number }> = [];

  constructor(
    readonly platform: Platform,
    readonly title: string,
  ) {}

  get enabled(): boolean {
    return true;
  }

  async getMe(): Promise<string> {
    return `Бот ${this.title}`;
  }

  async startPolling(): Promise<void> {
    // В тестах события передаются напрямую.
  }

  stop(): void {
    // no-op
  }

  async sendMessage(externalId: number, text: string, options: SendOptions = {}): Promise<void> {
    this.sent.push({ externalId, text, photos: options.photos?.length ?? 0 });
  }

  async answerCallback(): Promise<void> {
    // no-op
  }

  async downloadPhotos(_photos: IncomingPhoto[]): Promise<SavedPhoto[]> {
    return [];
  }
}

function messageEvent(user: IncomingUser, text: string): BotEvent {
  return { type: 'message', message: { user, chatId: user.externalId, text, photos: [] } };
}

function callbackEvent(user: IncomingUser, payload: string): BotEvent {
  return {
    type: 'callback',
    callback: { id: `cb-${payload}-${user.externalId}`, user, chatId: user.externalId, payload },
  };
}

test('боты MAX и Telegram работают с общей базой заявок', async () => {
  initDb(':memory:');
  const maxAdminId = 901_001;
  const telegramAdminId = 902_001;

  const savedMaxAdmins = new Set(config.max.adminIds);
  const savedTelegramAdmins = new Set(config.telegram.adminIds);
  config.max.adminIds.clear();
  config.telegram.adminIds.clear();
  config.max.adminIds.add(maxAdminId);
  config.telegram.adminIds.add(telegramAdminId);

  const max = new FakeTransport('max', 'MAX');
  const telegram = new FakeTransport('telegram', 'Telegram');
  const bot = new ItDeskBot([max, telegram]);
  const run = (platform: Platform, event: BotEvent) =>
    (bot as unknown as { handleEvent(platform: Platform, event: BotEvent): Promise<void> }).handleEvent(
      platform,
      event,
    );

  const telegramUser: IncomingUser = { externalId: 500_001, firstName: 'Иван', lastName: 'Петров' };
  const maxAdmin: IncomingUser = { externalId: maxAdminId, firstName: 'Пётр' };
  const telegramAdmin: IncomingUser = { externalId: telegramAdminId, firstName: 'Анна' };

  try {
    // Пользователь создаёт заявку в Telegram.
    await run('telegram', callbackEvent(telegramUser, 'new'));
    await run('telegram', messageEvent(telegramUser, '214'));
    await run('telegram', messageEvent(telegramUser, 'Не включается монитор, индикатор не горит'));

    const created = listTickets({ status: 'all' })[0];
    assert.ok(created, 'заявка должна быть создана');
    assert.equal(created.status, 'new');
    assert.equal(created.cabinet, '214');
    assert.equal(getIdentity(created.user_id)?.platform, 'telegram');

    // Новую заявку видят администраторы обеих платформ.
    assert.ok(
      max.sent.some((item) => item.externalId === maxAdminId && item.text.includes('Новая заявка')),
      'администратор MAX должен получить уведомление',
    );
    assert.ok(
      telegram.sent.some(
        (item) => item.externalId === telegramAdminId && item.text.includes('Новая заявка'),
      ),
      'администратор Telegram должен получить уведомление',
    );

    // Администратор MAX берёт заявку в работу — автор в Telegram получает уведомление.
    await run('max', callbackEvent(maxAdmin, `atake:${created.id}`));
    const taken = getTicket(created.id);
    assert.equal(taken?.status, 'in_progress');
    assert.equal(taken?.assignee_name, 'Пётр');
    assert.ok(
      telegram.sent.some(
        (item) => item.externalId === telegramUser.externalId && item.text.includes('принята в работу'),
      ),
      'автор в Telegram должен узнать, что заявку взяли в работу',
    );

    // Администратор MAX закрывает заявку с отчётом — автор в Telegram получает уведомление.
    await run('max', callbackEvent(maxAdmin, `aclose:${created.id}`));
    await run('max', messageEvent(maxAdmin, 'Заменил кабель питания'));
    const closed = getTicket(created.id);
    assert.equal(closed?.status, 'closed');
    assert.equal(closed?.close_reason, 'Заменил кабель питания');
    assert.ok(
      telegram.sent.some(
        (item) => item.externalId === telegramUser.externalId && item.text.includes('закрыта'),
      ),
      'автор в Telegram должен получить уведомление о закрытии',
    );

    const detail = getTicketDetail(created.id);
    assert.ok(detail?.comments.some((comment) => comment.kind === 'resolution'));

    // Вторая заявка создана в MAX, её ведёт администратор Telegram.
    await run('max', callbackEvent({ externalId: 700_001, firstName: 'Мария' }, 'new'));
    await run('max', messageEvent({ externalId: 700_001, firstName: 'Мария' }, '305'));
    await run(
      'max',
      messageEvent({ externalId: 700_001, firstName: 'Мария' }, 'Принтер печатает бледно, нужен картридж'),
    );

    const second = listTickets({ status: 'all' }).find(
      (ticket) => ticket.status === 'new' && ticket.cabinet === '305',
    );
    assert.ok(second);

    await run('telegram', callbackEvent(telegramAdmin, `atake:${second.id}`));
    assert.equal(getTicket(second.id)?.status, 'in_progress');
    assert.ok(
      max.sent.some(
        (item) => item.externalId === 700_001 && item.text.includes('принята в работу'),
      ),
      'автор в MAX должен получить уведомление от администратора Telegram',
    );

    await run('telegram', callbackEvent(telegramAdmin, `aclose:${second.id}`));
    await run('telegram', messageEvent(telegramAdmin, 'Картридж заменён'));
    assert.equal(getTicket(second.id)?.status, 'closed');
    assert.ok(
      max.sent.some((item) => item.externalId === 700_001 && item.text.includes('закрыта')),
      'автор в MAX должен получить уведомление о закрытии',
    );

    // Автор закрывает третью заявку сам: подтверждение и кнопка «Да».
    await run('telegram', callbackEvent(telegramUser, 'new'));
    await run('telegram', messageEvent(telegramUser, '108'));
    await run('telegram', messageEvent(telegramUser, 'Сломался сканер в МФУ'));
    const third = listTickets({ status: 'all' }).find(
      (ticket) => ticket.status === 'new' && ticket.cabinet === '108',
    );
    assert.ok(third);

    await run('telegram', callbackEvent(telegramUser, `uclose:${third.id}`));
    assert.equal(getTicket(third.id)?.status, 'new', 'до подтверждения заявка остаётся открытой');

    await run('telegram', callbackEvent(telegramUser, `uclose!:${third.id}`));
    assert.equal(getTicket(third.id)?.status, 'closed');
    assert.equal(getTicket(third.id)?.closed_by_name, 'Иван Петров');
  } finally {
    config.max.adminIds.clear();
    config.telegram.adminIds.clear();
    for (const id of savedMaxAdmins) config.max.adminIds.add(id);
    for (const id of savedTelegramAdmins) config.telegram.adminIds.add(id);
    closeDb();
  }
});
