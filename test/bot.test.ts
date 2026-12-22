import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/config.js';
import { ItDeskBot } from '../src/bot.js';
import {
  closeDb,
  createTicket,
  getIdentity,
  getPeopleStats,
  getStats,
  getTicket,
  getTicketDetail,
  initDb,
  listTickets,
  resolveUser,
  takeTicket,
  closeTicket,
  addComment,
  assignTicket,
  countTickets,
} from '../src/db.js';
import { formatDuration, isWithinWorkingSubmitWindow, plural, startOfDay, ticketNumber, workingDurationMs } from '../src/time.js';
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
  readonly payloads: string[] = [];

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
    for (const row of options.keyboard ?? []) {
      for (const button of row) {
        if (button.payload) this.payloads.push(button.payload);
      }
    }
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
  // Тест должен проходить в любое время суток: создание заявки ограничено 8:30–17:00 МСК.
  const originalNow = Date.now;
  Date.now = () => Date.UTC(2026, 11, 18, 7, 0, 0); // 10:00 Europe/Moscow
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
    await run('telegram', callbackEvent(telegramUser, 'bld:main'));
    await run('telegram', messageEvent(telegramUser, '214'));
    await run('telegram', messageEvent(telegramUser, 'Не включается монитор, индикатор не горит'));
    await run('telegram', messageEvent(telegramUser, '+7 900 000-00-00'));

    const created = listTickets({ status: 'all' })[0];
    assert.ok(created, 'заявка должна быть создана');
    assert.equal(created.status, 'new');
    assert.ok(created.cabinet.endsWith('214'));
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
    await run('max', callbackEvent({ externalId: 700_001, firstName: 'Мария' }, 'bld:new'));
    await run('max', messageEvent({ externalId: 700_001, firstName: 'Мария' }, '305'));
    await run(
      'max',
      messageEvent({ externalId: 700_001, firstName: 'Мария' }, 'Принтер печатает бледно, нужен картридж'),
    );
    await run('max', messageEvent({ externalId: 700_001, firstName: 'Мария' }, '+7 900 111-22-33'));

    const second = listTickets({ status: 'all' }).find(
      (ticket) => ticket.status === 'new' && ticket.cabinet.endsWith('305'),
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
    await run('telegram', callbackEvent(telegramUser, 'bld:main'));
    await run('telegram', messageEvent(telegramUser, '108'));
    await run('telegram', messageEvent(telegramUser, 'Сломался сканер в МФУ'));
    await run('telegram', messageEvent(telegramUser, '+7 900 444-55-66'));
    const third = listTickets({ status: 'all' }).find(
      (ticket) => ticket.status === 'new' && ticket.cabinet.endsWith('108'),
    );
    assert.ok(third);

    await run('telegram', callbackEvent(telegramUser, `uclose:${third.id}`));
    assert.equal(getTicket(third.id)?.status, 'new', 'до подтверждения заявка остаётся открытой');

    await run('telegram', callbackEvent(telegramUser, `uclose!:${third.id}`));
    assert.equal(getTicket(third.id)?.status, 'closed');
    assert.equal(getTicket(third.id)?.closed_by_name, 'Иван Петров');
  } finally {
    Date.now = originalNow;
    config.max.adminIds.clear();
    config.telegram.adminIds.clear();
    for (const id of savedMaxAdmins) config.max.adminIds.add(id);
    for (const id of savedTelegramAdmins) config.telegram.adminIds.add(id);
    closeDb();
  }
});

test('рабочее окно и среднее рабочее время решения', () => {
  const msk = (y: number, m: number, d: number, h: number, min: number) => Date.UTC(y, m - 1, d, h - 3, min, 0); // MSK = UTC+3

  // Суббота/воскресенье — нельзя подать.
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 19, 10, 0)), false); // Sat
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 20, 10, 0)), false); // Sun
  // Понедельник-пятница, но вне окна.
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 18, 8, 29)), false); // Fri 08:29
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 18, 17, 1)), false); // Fri 17:01
  // В рабочее окно будня.
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 18, 8, 30)), true);
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 18, 12, 0)), true);
  assert.equal(isWithinWorkingSubmitWindow(msk(2026, 12, 18, 17, 0)), true);

  // Пятница 16:50 -> понедельник 09:10: считаем только 10 мин пятницы + 10 мин понедельника.
  const friLate = msk(2026, 12, 18, 16, 50);
  const monMorning = msk(2026, 12, 21, 9, 10);
  assert.equal(workingDurationMs(friLate, monMorning), 20 * 60 * 1000);

  // Полностью внутри одного рабочего дня.
  const sameDayStart = msk(2026, 12, 18, 10, 0);
  const sameDayEnd = msk(2026, 12, 18, 11, 30);
  assert.equal(workingDurationMs(sameDayStart, sameDayEnd), 90 * 60 * 1000);

  // Через выходные не добавляет время.
  const friEnd = msk(2026, 12, 18, 16, 0);
  const monStart = msk(2026, 12, 21, 10, 0);
  assert.equal(workingDurationMs(friEnd, monStart), 2 * 60 * 60 * 1000); // 1h Fri + 1h Mon
});

test('админ MAX назначает исполнителя и удаляет заявку из бота', async () => {
  initDb(':memory:');
  const zhenyaId = 150613357;
  const assigneeId = 664479522;
  const authorId = 704_001;

  const savedMaxAdmins = new Set(config.max.adminIds);
  const savedTelegramAdmins = new Set(config.telegram.adminIds);
  config.max.adminIds.clear();
  config.telegram.adminIds.clear();
  config.max.adminIds.add(zhenyaId);
  config.max.adminIds.add(assigneeId);

  const max = new FakeTransport('max', 'MAX');
  const bot = new ItDeskBot([max]);
  const run = (platform: Platform, event: BotEvent) =>
    (bot as unknown as { handleEvent(platform: Platform, event: BotEvent): Promise<void> }).handleEvent(
      platform,
      event,
    );

  const zhenya: IncomingUser = { externalId: zhenyaId, firstName: 'Женя' };
  const assignee: IncomingUser = { externalId: assigneeId, firstName: 'Новый админ' };
  const author: IncomingUser = { externalId: authorId, firstName: 'Автор' };

  try {
    await run('max', messageEvent(assignee, '/id'));

    const ticket = createTicket({
      userId: resolveUser('max', authorId),
      userName: 'Автор',
      cabinet: '[Новый (Лабораторный Корпус)] 214',
      problem: 'Не работает розетка',
      contactPhone: '+7 900 000-00-00',
      photos: [],
    });

    await run('max', callbackEvent(zhenya, `at:${ticket.id}`));
    assert.ok(max.payloads.includes(`aassign:${ticket.id}`));
    assert.ok(max.payloads.includes(`adel:${ticket.id}`));

    await run('max', callbackEvent(zhenya, `aassign:${ticket.id}`));
    assert.ok(max.payloads.includes(`aassignto:${ticket.id}:${assigneeId}`));

    await run('max', callbackEvent(zhenya, `aassignto:${ticket.id}:${assigneeId}`));
    const assigned = getTicket(ticket.id);
    assert.equal(assigned?.status, 'in_progress');
    assert.equal(assigned?.assignee_name, 'Новый админ');
    assert.ok(
      max.sent.some((item) => item.externalId === authorId && item.text.includes('принята в работу')),
      'автор должен узнать об исполнителе',
    );
    assert.ok(
      max.sent.some((item) => item.externalId === assigneeId && item.text.includes('Вам назначена заявка')),
      'исполнитель должен получить уведомление',
    );

    await run('max', callbackEvent(zhenya, `adel:${ticket.id}`));
    assert.ok(max.payloads.includes(`adel!:${ticket.id}`));

    await run('max', callbackEvent(zhenya, `adel!:${ticket.id}`));
    assert.equal(getTicket(ticket.id), null);
    assert.ok(max.sent.some((item) => item.externalId === authorId && item.text.includes('удалена администратором')));
  } finally {
    config.max.adminIds.clear();
    config.telegram.adminIds.clear();
    for (const id of savedMaxAdmins) config.max.adminIds.add(id);
    for (const id of savedTelegramAdmins) config.telegram.adminIds.add(id);
    closeDb();
  }
});

test('статистика по людям и фильтр заявок по исполнителю', () => {
  initDb(':memory:');
  try {
    const adminA = resolveUser('max', 500001);
    const adminB = resolveUser('max', 500002);
    const author = resolveUser('max', 500003);

    const t1 = createTicket({
      userId: author,
      userName: 'Пользователь',
      cabinet: '101',
      problem: 'Не работает компьютер',
      contactPhone: '+7 900 000-00-01',
      photos: [],
    });
    const t2 = createTicket({
      userId: author,
      userName: 'Пользователь',
      cabinet: '102',
      problem: 'Не работает принтер',
      contactPhone: '+7 900 000-00-01',
      photos: [],
    });
    const t3 = createTicket({
      userId: author,
      userName: 'Пользователь',
      cabinet: '103',
      problem: 'Нужен кабель',
      contactPhone: '+7 900 000-00-01',
      photos: [],
    });

    assignTicket(t1.id, adminA, 'Анна', adminA, 'Анна');
    closeTicket(t1.id, adminA, 'Анна', null);
    assignTicket(t2.id, adminA, 'Анна', adminA, 'Анна');
    assignTicket(t3.id, adminB, 'Борис', adminB, 'Борис');

    const stats = getPeopleStats();
    const anna = stats.find((row) => row.assignee_id === adminA);
    const boris = stats.find((row) => row.assignee_id === adminB);
    assert.ok(anna);
    assert.ok(boris);
    assert.equal(anna.closed_count, 1);
    assert.equal(anna.closed_today, 1);
    assert.equal(anna.active_count, 1);
    assert.equal(anna.in_progress_count, 1);
    assert.ok(anna.avg_resolution_ms !== null && anna.avg_resolution_ms >= 0 && anna.avg_resolution_ms < 60_000);
    assert.ok(anna.last_closed_at);
    assert.equal(boris.closed_count, 0);
    assert.equal(boris.active_count, 1);

    assert.equal(countTickets({ status: 'all', assigneeId: adminA }), 2);
    assert.equal(listTickets({ status: 'all', assigneeId: adminA }).length, 2);
    assert.equal(countTickets({ status: 'all', assigneeId: adminB }), 1);
    assert.equal(countTickets({ status: 'all', assigneeId: 'none' }), 0);
  } finally {
    closeDb();
  }
});
