import { adminIdsFor, isAdmin as isConfiguredAdmin } from './config.js';
import * as store from './db.js';
import type { SavedPhoto } from './media.js';
import { displayUserName } from './transport.js';
import type {
  BotEvent,
  BotTransport,
  IncomingCallback,
  IncomingMessage,
  IncomingPhoto,
  IncomingUser,
} from './transport.js';
import { isWithinWorkingSubmitWindow, ticketNumber } from './time.js';
import { STATUS_META } from './types.js';
import type { AttachmentRow, CommentRow, Platform, TicketListItem, TicketRow } from './types.js';
import {
  adminListKeyboard,
  adminPanelKeyboard,
  adminTicketKeyboard,
  afterCreateKeyboard,
  assignTicketKeyboard,
  backToTicketKeyboard,
  buildingKeyboard,
  cancelKeyboard,
  closeConfirmKeyboard,
  closeReasonKeyboard,
  deleteConfirmKeyboard,
  editTicketKeyboard,
  mainMenuKeyboard,
  myTicketsKeyboard,
  ticketKeyboard,
} from './keyboards.js';
import type { Keyboard } from './keyboards.js';
import {
  adminListText,
  adminPanelText,
  adminCommentHint,
  askBuildingText,
  askCabinetText,
  askContactText,
  askProblemText,
  assignmentNotificationText,
  closeReasonHint,
  closedNotificationText,
  commentNotificationText,
  deleteConfirmText,
  helpText,
  myTicketsText,
  newTicketAdminText,
  photoHeaderText,
  reopenNotificationText,
  takenNotificationText,
  ticketCreatedText,
  ticketDetailText,
  ticketOutOfHoursText,
  userEditedNotificationText,
  welcomeText,
} from './texts.js';

interface BotContext {
  /** Внутренний ID в базе (уникален для пары платформа + внешний ID). */
  userId: number;
  platform: Platform;
  /** ID пользователя в MAX/Telegram. */
  externalId: number;
  chatId: number;
  name: string;
  username: string | null;
  isAdmin: boolean;
}

type AdminListFilter = 'new' | 'in_progress' | 'closed' | 'all';

const LIST_PAGE_SIZE = 5;

function platformName(platform: Platform): string {
  return platform === 'max' ? 'MAX' : 'Telegram';
}

function isAdminFilter(value: string | undefined): value is AdminListFilter {
  return value === 'new' || value === 'in_progress' || value === 'closed' || value === 'all';
}

function parseId(value: string | undefined): number | null {
  if (!value) return null;
  const id = Number.parseInt(value, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function defaultAdminBack(ticket: TicketRow): string {
  if (ticket.status === 'new') return 'al:new:0';
  if (ticket.status === 'in_progress') return 'al:in_progress:0';
  return 'al:closed:0';
}

function commandOf(text: string): string {
  const first = text.trim().split(/\s+/)[0] ?? '';
  return first.split('@')[0]?.toLowerCase() ?? '';
}

function deepLinkTicket(text: string): number | null {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const candidates = parts.length > 1 ? parts.slice(1) : parts;
  for (const candidate of candidates) {
    const match = candidate.match(/^(?:ticket[_-]?|t)(\d+)$/i);
    if (match) return Number.parseInt(match[1]!, 10);
  }
  return null;
}

export class ItDeskBot {
  private readonly transports = new Map<Platform, BotTransport>();

  constructor(transports: BotTransport[]) {
    for (const transport of transports) this.transports.set(transport.platform, transport);
  }

  async start(): Promise<void> {
    const enabled = [...this.transports.values()].filter((transport) => transport.enabled);
    if (enabled.length === 0) {
      console.warn('[bot] Ни один бот не включён: задайте MAX_BOT_TOKEN и/или TELEGRAM_BOT_TOKEN.');
      return;
    }

    await Promise.all(
      enabled.map((transport) =>
        transport.startPolling((event) => this.handleEvent(transport.platform, event)),
      ),
    );
  }

  stop(): void {
    for (const transport of this.transports.values()) transport.stop();
  }

  private async handleEvent(platform: Platform, event: BotEvent): Promise<void> {
    try {
      if (event.type === 'started') {
        const ctx = this.touchUser(platform, event.user, event.chatId);
        store.clearState(ctx.userId);

        const ticketId = event.payload ? deepLinkTicket(event.payload) : null;
        if (ticketId) {
          const ticket = store.getTicket(ticketId);
          if (ticket && (ctx.isAdmin || ticket.user_id === ctx.userId)) {
            await this.showTicket(ctx, ticketId, ctx.isAdmin ? 'admin' : 'user');
            return;
          }
        }

        await this.showMainMenu(ctx, welcomeText(ctx.name, ctx.isAdmin));
        return;
      }

      if (event.type === 'message') {
        await this.handleMessage(platform, event.message);
        return;
      }

      await this.handleCallback(platform, event.callback);
    } catch (error) {
      console.error(
        `[bot] Ошибка обработки события ${event.type} (${platform}):`,
        errorMessage(error),
      );
    }
  }

  private async handleMessage(platform: Platform, message: IncomingMessage): Promise<void> {
    const ctx = this.touchUser(platform, message.user, message.chatId);
    const text = message.text;
    const photos = message.photos;

    if (text) {
      const command = commandOf(text);
      if (command === '/start' || command === '/menu') {
        store.clearState(ctx.userId);

        const ticketId = deepLinkTicket(text);
        if (ticketId) {
          const ticket = store.getTicket(ticketId);
          if (ticket && (ctx.isAdmin || ticket.user_id === ctx.userId)) {
            await this.showTicket(ctx, ticketId, ctx.isAdmin ? 'admin' : 'user');
            return;
          }
        }

        await this.showMainMenu(ctx, welcomeText(ctx.name, ctx.isAdmin));
        return;
      }
      if (command === '/cancel') {
        store.clearState(ctx.userId);
        await this.reply(ctx, '✖️ Действие отменено.');
        await this.showMainMenu(ctx);
        return;
      }
      if (command === '/help') {
        await this.reply(ctx, helpText(ctx.isAdmin), mainMenuKeyboard(ctx.isAdmin));
        return;
      }
      if (command === '/id') {
        await this.reply(
          ctx,
          [
            `🆔 Ваш ID в ${platformName(ctx.platform)}: ${ctx.externalId}`,
            ctx.isAdmin ? '✅ Вы администратор ИТ-отдела.' : 'Вы обычный пользователь.',
            '',
            ctx.platform === 'max'
              ? 'ID администраторов MAX задаются в .env в переменной MAX_ADMIN_IDS (или ADMIN_IDS).'
              : 'ID администраторов Telegram задаются в .env в переменной TELEGRAM_ADMIN_IDS.',
          ].join('\n'),
        );
        return;
      }
      if (command === '/admin') {
        store.clearState(ctx.userId);
        if (!ctx.isAdmin) {
          await this.reply(ctx, '⛔ У вас нет доступа к админ-панели.');
          return;
        }
        await this.showAdminPanel(ctx);
        return;
      }
      if (command.startsWith('/')) {
        await this.reply(ctx, 'Неизвестная команда. Используйте /menu или кнопки ниже.');
        return;
      }
    }

    const state = store.getState(ctx.userId);
    if (state) {
      await this.handleState(ctx, state.state, state.ticket_id, text, photos);
      return;
    }

    if (photos.length > 0 && !text) {
      await this.reply(
        ctx,
        '📷 Фото можно приложить при создании заявки или из её карточки. Выберите действие в меню.',
        mainMenuKeyboard(ctx.isAdmin),
      );
      return;
    }

    await this.showMainMenu(
      ctx,
      `Выберите действие в меню ниже.\n\n${welcomeText(ctx.name, ctx.isAdmin)}`,
    );
  }

  private async handleState(
    ctx: BotContext,
    state: string,
    ticketId: number | null,
    text: string,
    photos: IncomingPhoto[],
  ): Promise<void> {
    switch (state) {
      case 'create:building': {
        await this.reply(ctx, askBuildingText(), buildingKeyboard());
        return;
      }

      case 'create:cabinet': {
        const stateRow = store.getState(ctx.userId);
        const data = stateRow ? (JSON.parse(stateRow.data) as { building?: string }) : {};
        const building = data.building?.trim() || 'Не указан';
        if (!text) {
          await this.reply(ctx, '🏢 Напишите номер кабинета текстом, пожалуйста.', cancelKeyboard());
          return;
        }
        if (text.length > 80) {
          await this.reply(ctx, 'Слишком длинное название кабинета. Напишите короче (до 80 символов), например: 214 или Библиотека.', cancelKeyboard());
          return;
        }
        store.setState(ctx.userId, 'create:problem', null, { building, cabinet: text });
        await this.reply(ctx, askProblemText(text, building), cancelKeyboard());
        return;
      }

      case 'create:problem': {
        const stateRow = store.getState(ctx.userId);
        const data = stateRow ? (JSON.parse(stateRow.data) as { building?: string; cabinet?: string }) : {};
        const building = data.building?.trim() || 'Не указан';
        const cabinet = data.cabinet?.trim() || '—';
        if (!text) {
          await this.reply(ctx, '📝 Опишите проблему текстом. Это обязательное поле. Фото можно приложить к этому же сообщению.', cancelKeyboard());
          return;
        }
        if (text.length < 3) {
          await this.reply(ctx, 'Опишите проблему чуть подробнее — хотя бы несколько слов.', cancelKeyboard());
          return;
        }
        let savedPhotos: SavedPhoto[] = [];
        if (photos.length > 0) {
          await this.reply(ctx, '📎 Загружаю фото…');
          savedPhotos = await this.downloadPhotos(ctx, photos);
        }
        store.setState(ctx.userId, 'create:contact', null, { building, cabinet, problem: text, photos: savedPhotos });
        await this.reply(ctx, askContactText(cabinet, building), cancelKeyboard());
        return;
      }

      case 'create:contact': {
        const stateRow = store.getState(ctx.userId);
        const data = stateRow ? (JSON.parse(stateRow.data) as { building?: string; cabinet?: string; problem?: string; photos?: SavedPhoto[] }) : {};
        const building = data.building?.trim() || 'Не указан';
        const cabinet = data.cabinet?.trim() || '—';
        const problem = data.problem?.trim() || '';
        const pendingPhotos = Array.isArray(data.photos) ? data.photos : [];
        if (!text) {
          await this.reply(ctx, '📞 Укажите номер телефона текстом. Это обязательное поле (например: +7 900 000-00-00).', cancelKeyboard());
          return;
        }
        const phone = text.trim();
        const phoneDigits = phone.replace(/\D/g, '');
        if (phoneDigits.length < 5 || phone.length > 40) {
          await this.reply(ctx, 'Укажите корректный номер телефона (например: +7 900 000-00-00).', cancelKeyboard());
          return;
        }
        if (!problem || !cabinet || cabinet === '—') {
          store.clearState(ctx.userId);
          await this.reply(ctx, 'Не удалось собрать данные заявки. Начните заново, пожалуйста.', mainMenuKeyboard(ctx.isAdmin));
          return;
        }
        if (!isWithinWorkingSubmitWindow()) {
          store.clearState(ctx.userId);
          await this.reply(ctx, ticketOutOfHoursText(), mainMenuKeyboard(ctx.isAdmin));
          return;
        }
        let savedPhotos = pendingPhotos;
        if (photos.length > 0) {
          await this.reply(ctx, '📎 Загружаю фото к вашей заявке…');
          const extra = await this.downloadPhotos(ctx, photos);
          savedPhotos = [...pendingPhotos, ...extra];
        }
        const ticket = store.createTicket({
          userId: ctx.userId,
          userName: ctx.name,
          userUsername: ctx.username,
          cabinet: `[${building}] ${cabinet}`,
          problem,
          contactPhone: phone,
          photos: savedPhotos,
        });
        store.clearState(ctx.userId);

        await this.reply(ctx, ticketCreatedText(ticket, savedPhotos.length), afterCreateKeyboard(ticket.id));
        await this.notifyAdminsNewTicket(ticket, savedPhotos.length);
        return;
      }

      case 'edit:cabinet': {
        const ticket = await this.requireOwnTicket(ctx, ticketId);
        if (!ticket) return;
        if (!text) {
          await this.reply(ctx, 'Напишите новый номер кабинета.', cancelKeyboard());
          return;
        }
        if (text.length > 80) {
          await this.reply(ctx, 'Слишком длинное название кабинета. Напишите короче (до 80 символов).', cancelKeyboard());
          return;
        }
        const updated = store.updateTicketFields(ticket.id, { cabinet: text });
        store.addEvent(ticket.id, 'edited_cabinet', ctx.userId, ctx.name, `Кабинет: ${text}`);
        store.clearState(ctx.userId);
        await this.reply(ctx, `✅ Кабинет изменён на «${text}».`);
        if (updated) {
          await this.showTicket(ctx, updated.id, ctx.isAdmin ? 'admin' : 'user');
          await this.notifyAudience(
            updated,
            userEditedNotificationText(updated, `кабинет → ${text}`),
            this.openTicketKeyboard(updated.id),
          );
        }
        return;
      }

      case 'edit:problem': {
        const ticket = await this.requireOwnTicket(ctx, ticketId);
        if (!ticket) return;
        if (!text || text.length < 3) {
          await this.reply(ctx, 'Опишите проблему подробнее.', cancelKeyboard());
          return;
        }
        store.updateTicketFields(ticket.id, { problem: text });
        store.addEvent(ticket.id, 'edited_problem', ctx.userId, ctx.name, 'Описание изменено');
        store.clearState(ctx.userId);
        await this.reply(ctx, '✅ Описание заявки обновлено.');
        const updated = store.getTicket(ticket.id);
        if (updated) {
          await this.showTicket(ctx, updated.id, ctx.isAdmin ? 'admin' : 'user');
          await this.notifyAudience(
            updated,
            userEditedNotificationText(updated, 'описание проблемы'),
            this.openTicketKeyboard(updated.id),
          );
        }
        return;
      }

      case 'user:photo': {
        const ticket = await this.requireOwnTicket(ctx, ticketId);
        if (!ticket) return;
        const saved = await this.downloadPhotos(ctx, photos);
        if (saved.length === 0) {
          await this.reply(
            ctx,
            'Пришлите фотографию файлом или изображением (JPG, PNG). Или нажмите «Отмена».',
            cancelKeyboard(),
          );
          return;
        }
        const comment = store.addComment({
          ticketId: ticket.id,
          authorId: ctx.userId,
          authorName: ctx.name,
          role: 'user',
          kind: 'message',
          text: text || '📷 Добавлено фото',
          photos: saved,
        });
        store.clearState(ctx.userId);
        await this.reply(ctx, `✅ Фото добавлено к заявке ${ticketNumber(ticket.id)}.`);
        await this.showTicket(ctx, ticket.id, ctx.isAdmin ? 'admin' : 'user');
        await this.notifyCommentAudience(ticket, comment);
        return;
      }

      case 'admin:comment': {
        if (!ctx.isAdmin) {
          store.clearState(ctx.userId);
          await this.reply(ctx, '⛔ Недостаточно прав.');
          return;
        }
        const ticket = ticketId ? store.getTicket(ticketId) : null;
        if (!ticket) {
          store.clearState(ctx.userId);
          await this.reply(ctx, 'Заявка не найдена.');
          return;
        }
        const saved = await this.downloadPhotos(ctx, photos);
        if (!text && saved.length === 0) {
          await this.reply(ctx, 'Напишите комментарий или приложите фото.', cancelKeyboard());
          return;
        }
        if (saved.length > 0) await this.reply(ctx, '⏳ Загружаю фото…');
        const comment = store.addComment({
          ticketId: ticket.id,
          authorId: ctx.userId,
          authorName: ctx.name,
          role: 'admin',
          kind: 'message',
          text: text || '📷 Фото по заявке',
          photos: saved,
        });
        store.clearState(ctx.userId);
        await this.reply(ctx, `✅ Комментарий по заявке ${ticketNumber(ticket.id)} отправлен автору.`);
        await this.showTicket(ctx, ticket.id, 'admin');
        await this.notifyAuthorAboutComment(ticket, comment);
        return;
      }

      case 'admin:photo': {
        if (!ctx.isAdmin) {
          store.clearState(ctx.userId);
          return;
        }
        const ticket = ticketId ? store.getTicket(ticketId) : null;
        if (!ticket) {
          store.clearState(ctx.userId);
          await this.reply(ctx, 'Заявка не найдена.');
          return;
        }
        const saved = await this.downloadPhotos(ctx, photos);
        if (saved.length === 0) {
          await this.reply(ctx, 'Пришлите фото (JPG, PNG) или нажмите «Отмена».', cancelKeyboard());
          return;
        }
        const comment = store.addComment({
          ticketId: ticket.id,
          authorId: ctx.userId,
          authorName: ctx.name,
          role: 'admin',
          kind: 'message',
          text: text || '📷 Фото по заявке',
          photos: saved,
        });
        store.clearState(ctx.userId);
        await this.reply(ctx, `✅ Фото добавлено к заявке ${ticketNumber(ticket.id)}.`);
        await this.showTicket(ctx, ticket.id, 'admin');
        await this.notifyAuthorAboutComment(ticket, comment);
        return;
      }

      case 'admin:close': {
        if (!ctx.isAdmin) {
          store.clearState(ctx.userId);
          return;
        }
        const ticket = ticketId ? store.getTicket(ticketId) : null;
        if (!ticket) {
          store.clearState(ctx.userId);
          await this.reply(ctx, 'Заявка не найдена.');
          return;
        }
        const saved = await this.downloadPhotos(ctx, photos);
        if (saved.length > 0) await this.reply(ctx, '⏳ Загружаю фото…');

        const reason = text.trim() || (saved.length > 0 ? 'Выполнено, приложены фото' : null);
        let comment: CommentRow | null = null;
        if (reason || saved.length > 0) {
          comment = store.addComment({
            ticketId: ticket.id,
            authorId: ctx.userId,
            authorName: ctx.name,
            role: 'admin',
            kind: 'resolution',
            text: reason ?? '📷 Фото выполнения',
            photos: saved,
          });
        }

        const closed = store.closeTicket(ticket.id, ctx.userId, ctx.name, reason);
        store.clearState(ctx.userId);
        if (!closed) {
          await this.reply(ctx, 'Заявка уже закрыта.');
          return;
        }
        await this.reply(ctx, `✅ Заявка ${ticketNumber(ticket.id)} закрыта. Автор уведомлён.`);
        await this.showTicket(ctx, closed.id, 'admin');

        await this.sendToUser(
          closed.user_id,
          closedNotificationText(closed),
          this.openTicketKeyboard(closed.id),
          comment ? this.commentPhotos(comment) : [],
        );
        return;
      }

      default:
        store.clearState(ctx.userId);
        await this.showMainMenu(ctx);
    }
  }

  private async handleCallback(platform: Platform, callback: IncomingCallback): Promise<void> {
    this.transports
      .get(platform)
      ?.answerCallback(callback.id)
      .catch(() => undefined);

    const ctx = this.touchUser(platform, callback.user, callback.chatId);
    const payload = callback.payload;
    const parts = payload.split(':');
    let action = parts[0] ?? '';
    let first = parts[1];
    const second = parts[2];

    // Совместимость с ранними кнопками вида «uclose!123» (без двоеточия).
    if (action.startsWith('uclose!')) {
      first = action.slice('uclose!'.length) || first;
      action = 'uclose!';
    }

    if (action === 'noop') return;
    if (action === 'menu') {
      store.clearState(ctx.userId);
      await this.showMainMenu(ctx, welcomeText(ctx.name, ctx.isAdmin));
      return;
    }
    if (action === 'help') {
      await this.reply(ctx, helpText(ctx.isAdmin), mainMenuKeyboard(ctx.isAdmin));
      return;
    }
    if (action === 'cancel') {
      store.clearState(ctx.userId);
      await this.reply(ctx, '✖️ Действие отменено.');
      await this.showMainMenu(ctx);
      return;
    }
    if (action === 'new') {
      store.clearState(ctx.userId);
      if (!isWithinWorkingSubmitWindow()) {
        await this.reply(ctx, ticketOutOfHoursText(), mainMenuKeyboard(ctx.isAdmin));
        return;
      }
      store.setState(ctx.userId, 'create:building');
      await this.reply(ctx, askBuildingText(), buildingKeyboard());
      return;
    }
    if (action === 'bld') {
      const building = first === 'new' ? 'Новый (Лабораторный Корпус)' : first === 'main' ? 'Основной (Основное здание + Концертный зал)' : null;
      if (!building) {
        await this.reply(ctx, askBuildingText(), buildingKeyboard());
        return;
      }
      if (!isWithinWorkingSubmitWindow()) {
        store.clearState(ctx.userId);
        await this.reply(ctx, ticketOutOfHoursText(), mainMenuKeyboard(ctx.isAdmin));
        return;
      }
      store.setState(ctx.userId, 'create:cabinet', null, { building });
      await this.reply(ctx, askCabinetText(building), cancelKeyboard());
      return;
    }
    if (action === 'my') {
      await this.showMyTickets(ctx, Number.parseInt(first ?? '0', 10) || 0);
      return;
    }
    if (action === 't') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      await this.showTicket(ctx, ticketId, ctx.isAdmin ? 'admin' : 'user');
      return;
    }
    if (action === 'photos') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      await this.showTicketPhotos(ctx, ticketId);
      return;
    }
    if (action === 'edit') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = await this.requireOwnTicket(ctx, ticketId);
      if (!ticket) return;
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'Закрытую заявку редактировать нельзя. Создайте новую.');
        return;
      }
      await this.reply(ctx, `✏️ Что изменить в заявке ${ticketNumber(ticket.id)}?`, editTicketKeyboard(ticket.id));
      return;
    }
    if (action === 'ecab' || action === 'edesc') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = await this.requireOwnTicket(ctx, ticketId);
      if (!ticket) return;
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'Закрытую заявку редактировать нельзя.');
        return;
      }
      if (action === 'ecab') {
        store.setState(ctx.userId, 'edit:cabinet', ticket.id);
        await this.reply(ctx, '🏢 Напишите новый номер кабинета.', cancelKeyboard());
      } else {
        store.setState(ctx.userId, 'edit:problem', ticket.id);
        await this.reply(ctx, '📝 Напишите новое описание проблемы.', cancelKeyboard());
      }
      return;
    }
    if (action === 'uphoto') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = await this.requireOwnTicket(ctx, ticketId);
      if (!ticket) return;
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'К закрытой заявке нельзя добавить фото.');
        return;
      }
      store.setState(ctx.userId, 'user:photo', ticket.id);
      await this.reply(
        ctx,
        `📷 Отправьте фото по заявке ${ticketNumber(ticket.id)} одним сообщением (до 12 штук).`,
        cancelKeyboard(),
      );
      return;
    }
    if (action === 'uclose') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = await this.requireOwnTicket(ctx, ticketId);
      if (!ticket) return;
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'Заявка уже закрыта.');
        return;
      }
      await this.reply(
        ctx,
        `Закрыть заявку ${ticketNumber(ticket.id)}?\n\nЗакрывайте, только если проблема решена.`,
        closeConfirmKeyboard(ticket.id),
      );
      return;
    }
    if (action === 'uclose!') {
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = await this.requireOwnTicket(ctx, ticketId);
      if (!ticket) return;
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'Заявка уже закрыта.');
        return;
      }
      store.addComment({
        ticketId: ticket.id,
        authorId: ctx.userId,
        authorName: ctx.name,
        role: 'system',
        kind: 'status',
        text: 'Заявка закрыта автором',
      });
      const closed = store.closeTicket(ticket.id, ctx.userId, ctx.name, 'Закрыта автором заявки');
      store.clearState(ctx.userId);
      if (!closed) return;
      await this.reply(
        ctx,
        `✅ Заявка ${ticketNumber(closed.id)} закрыта.\n\nСпасибо! Если проблема повторится — создайте новую заявку.`,
        mainMenuKeyboard(ctx.isAdmin),
      );
      await this.notifyAudience(
        closed,
        `❎ Автор закрыл(а) заявку ${ticketNumber(closed.id)}\n\n🏢 Кабинет: ${closed.cabinet}\n👤 ${closed.user_name}`,
        this.openTicketKeyboard(closed.id),
        [],
        ctx.userId,
      );
      return;
    }

    if (action === 'admin') {
      if (!ctx.isAdmin) {
        await this.reply(ctx, '⛔ У вас нет доступа к админ-панели.');
        return;
      }
      await this.showAdminPanel(ctx);
      return;
    }
    if (action === 'al') {
      if (!ctx.isAdmin) {
        await this.reply(ctx, '⛔ У вас нет доступа к админ-панели.');
        return;
      }
      const filter = isAdminFilter(first) ? first : 'new';
      const page = Number.parseInt(second ?? '0', 10) || 0;
      await this.showAdminList(ctx, filter, page);
      return;
    }
    if (action === 'at') {
      if (!ctx.isAdmin) {
        await this.reply(ctx, '⛔ У вас нет доступа к заявке.');
        return;
      }
      const ticketId = parseId(first);
      if (ticketId) await this.showTicket(ctx, ticketId, 'admin');
      return;
    }
    if (action === 'atake') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка не найдена.');
        return;
      }
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'Заявка уже закрыта.');
        return;
      }
      if (ticket.status === 'in_progress' && ticket.assignee_id !== ctx.userId) {
        await this.reply(ctx, `Заявка уже в работе у ${ticket.assignee_name ?? 'другого администратора'}.`);
        return;
      }
      const wasNew = ticket.status === 'new';
      const updated = store.takeTicket(ticket.id, ctx.userId, ctx.name);
      store.clearState(ctx.userId);
      if (!updated) return;
      await this.reply(ctx, `▶️ Заявка ${ticketNumber(updated.id)} взята в работу.`);
      await this.showTicket(ctx, updated.id, 'admin');
      if (wasNew) {
        await this.sendToUser(
          updated.user_id,
          takenNotificationText(updated, ctx.name),
          this.openTicketKeyboard(updated.id),
        );
      }
      return;
    }
    if (action === 'acomment' || action === 'aphoto' || action === 'aclose') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка не найдена.');
        return;
      }
      if (action === 'acomment') {
        store.setState(ctx.userId, 'admin:comment', ticket.id);
        await this.reply(ctx, adminCommentHint(ticket), cancelKeyboard());
      } else if (action === 'aphoto') {
        store.setState(ctx.userId, 'admin:photo', ticket.id);
        await this.reply(
          ctx,
          `📷 Отправьте фото по заявке ${ticketNumber(ticket.id)}. Автор увидит их в истории.`,
          cancelKeyboard(),
        );
      } else {
        if (ticket.status === 'closed') {
          await this.reply(ctx, 'Заявка уже закрыта.');
          return;
        }
        store.setState(ctx.userId, 'admin:close', ticket.id);
        await this.reply(ctx, closeReasonHint(ticket), closeReasonKeyboard(ticket.id));
      }
      return;
    }
    if (action === 'acloseskip') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка не найдена.');
        return;
      }
      const closed = store.closeTicket(ticket.id, ctx.userId, ctx.name, null);
      store.clearState(ctx.userId);
      if (!closed) {
        await this.reply(ctx, 'Заявка уже закрыта.');
        return;
      }
      await this.reply(ctx, `✅ Заявка ${ticketNumber(closed.id)} закрыта без отчёта.`);
      await this.showTicket(ctx, closed.id, 'admin');
      await this.sendToUser(closed.user_id, closedNotificationText(closed), this.openTicketKeyboard(closed.id));
      return;
    }
    if (action === 'areopen') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const reopened = store.reopenTicket(ticketId, ctx.userId, ctx.name);
      store.clearState(ctx.userId);
      if (!reopened) {
        await this.reply(ctx, 'Не удалось вернуть заявку в работу.');
        return;
      }
      await this.reply(ctx, `🔁 Заявка ${ticketNumber(reopened.id)} возвращена в работу.`);
      await this.showTicket(ctx, reopened.id, 'admin');
      await this.sendToUser(
        reopened.user_id,
        reopenNotificationText(reopened),
        this.openTicketKeyboard(reopened.id),
      );
      return;
    }

    if (action === 'aassign') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка не найдена.');
        return;
      }
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'На закрытую заявку нельзя назначить исполнителя. Сначала верните её в работу.');
        return;
      }
      const known = store.listUsersByExternalIds('max', [...adminIdsFor('max')]);
      const assignees = [...adminIdsFor('max')]
        .map((id) => {
          const user = known.get(String(id));
          return { id, name: user?.name?.trim() || `ID ${id}`, known: Boolean(user) };
        })
        .sort((a, b) => Number(b.known) - Number(a.known) || a.name.localeCompare(b.name, 'ru') || a.id - b.id);
      if (assignees.length === 0) {
        await this.reply(ctx, 'Список администраторов пуст. Проверьте MAX_ADMIN_IDS в .env.');
        return;
      }
      await this.reply(
        ctx,
        `👤 Кому назначить заявку ${ticketNumber(ticket.id)}?\n\nИмена берутся из MAX — админ, который ещё не писал боту, показан по ID.`,
        assignTicketKeyboard(ticket.id, assignees),
      );
      return;
    }

    if (action === 'aassignto') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      const assigneeId = parseId(second);
      if (!ticketId || !assigneeId) return;
      if (!isConfiguredAdmin('max', assigneeId)) {
        await this.reply(ctx, '⛔ Исполнителя нет в списке администраторов MAX.');
        return;
      }
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка не найдена.');
        return;
      }
      if (ticket.status === 'closed') {
        await this.reply(ctx, 'Заявка уже закрыта.');
        return;
      }
      const assigneeName = store.getUserByExternal('max', assigneeId)?.name?.trim() || `ID ${assigneeId}`;
      const wasNew = ticket.status === 'new';
      const updated = store.assignTicket(
        ticket.id,
        store.resolveUser('max', assigneeId),
        assigneeName,
        ctx.userId,
        ctx.name,
      );
      store.clearState(ctx.userId);
      if (!updated) {
        await this.reply(ctx, 'Не удалось назначить исполнителя.');
        return;
      }
      await this.reply(ctx, `✅ Исполнитель заявки ${ticketNumber(updated.id)}: ${assigneeName}.`);
      await this.showTicket(ctx, updated.id, 'admin');
      await this.sendToUser(
        updated.user_id,
        wasNew
          ? takenNotificationText(updated, assigneeName)
          : assignmentNotificationText(updated, assigneeName, ctx.name),
        this.openTicketKeyboard(updated.id),
      );
      if (ctx.platform !== 'max' || ctx.externalId !== assigneeId) {
        await this.sendToUser(
          store.resolveUser('max', assigneeId),
          assignmentNotificationText(updated, assigneeName, ctx.name),
          this.openTicketKeyboard(updated.id, true),
        );
      }
      return;
    }

    if (action === 'adel') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка не найдена.');
        return;
      }
      await this.reply(ctx, deleteConfirmText(ticket), deleteConfirmKeyboard(ticket.id));
      return;
    }

    if (action === 'adel!') {
      if (!ctx.isAdmin) return;
      const ticketId = parseId(first);
      if (!ticketId) return;
      const ticket = store.getTicket(ticketId);
      if (!ticket) {
        await this.reply(ctx, 'Заявка уже удалена.');
        return;
      }
      const removed = store.deleteTicket(ticket.id);
      store.clearState(ctx.userId);
      if (!removed) {
        await this.reply(ctx, 'Не удалось удалить заявку.');
        return;
      }
      await this.reply(ctx, `🗑 Заявка ${ticketNumber(ticket.id)} удалена.`, mainMenuKeyboard(ctx.isAdmin));
      await this.sendToUser(
        ticket.user_id,
        `🗑 Заявка ${ticketNumber(ticket.id)} удалена администратором ${ctx.name}.\n\nЕсли проблема осталась, создайте новую заявку.`,
        mainMenuKeyboard(false),
      );
      await this.notifyAudience(
        ticket,
        `🗑 Администратор ${ctx.name} удалил(а) заявку ${ticketNumber(ticket.id)}\n\n🏢 Кабинет: ${ticket.cabinet}\n👤 ${ticket.user_name}`,
        undefined,
        [],
        ctx.userId,
      );
      return;
    }

    await this.showMainMenu(ctx);
  }

  // ── Views ────────────────────────────────────────────────────────────────

  private async showMainMenu(ctx: BotContext, text?: string): Promise<void> {
    const stats = store.getStats();
    const body = text ?? welcomeText(ctx.name, ctx.isAdmin);
    await this.reply(ctx, body, mainMenuKeyboard(ctx.isAdmin, stats.activeCount));
  }

  private async showMyTickets(ctx: BotContext, page: number): Promise<void> {
    const total = store.getUserTicketCount(ctx.userId);
    const totalPages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const tickets = store.getUserTickets(ctx.userId, LIST_PAGE_SIZE, safePage * LIST_PAGE_SIZE);
    const buttons = tickets.map((ticket) => ({
      id: ticket.id,
      status: ticket.status,
      label: `${STATUS_META[ticket.status].label} · каб. ${ticket.cabinet}`,
    }));
    await this.reply(
      ctx,
      myTicketsText(tickets, safePage, totalPages, total),
      myTicketsKeyboard(buttons, safePage, totalPages),
    );
  }

  private async showTicket(ctx: BotContext, ticketId: number, mode: 'user' | 'admin'): Promise<void> {
    const detail = store.getTicketDetail(ticketId);
    if (!detail) {
      await this.reply(ctx, 'Заявка не найдена. Возможно, она была удалена.');
      return;
    }
    if (mode === 'admin' && !ctx.isAdmin) {
      await this.reply(ctx, '⛔ У вас нет доступа к этой заявке.');
      return;
    }
    if (mode === 'user' && !ctx.isAdmin && detail.user_id !== ctx.userId) {
      await this.reply(ctx, '⛔ Это не ваша заявка.');
      return;
    }

    const allPhotos = store.getAttachments(detail.id);
    const back = mode === 'admin' ? defaultAdminBack(detail) : 'my:0';
    const text = ticketDetailText(detail, { admin: mode === 'admin' });
    const keyboard =
      mode === 'admin'
        ? adminTicketKeyboard(detail.id, detail.status, allPhotos.length, back)
        : ticketKeyboard(detail.id, detail.status, allPhotos.length, back);
    await this.reply(ctx, text, keyboard);
  }

  private async showTicketPhotos(ctx: BotContext, ticketId: number): Promise<void> {
    const ticket = store.getTicket(ticketId);
    if (!ticket) {
      await this.reply(ctx, 'Заявка не найдена.');
      return;
    }
    if (!ctx.isAdmin && ticket.user_id !== ctx.userId) {
      await this.reply(ctx, '⛔ Это не ваша заявка.');
      return;
    }
    const photos = store.getAttachments(ticketId);
    if (photos.length === 0) {
      await this.reply(ctx, 'К этой заявке пока нет фото.');
      return;
    }
    const suffix = photos.length > 10 ? `\nПоказаны первые 10 из ${photos.length}.` : '';
    await this.reply(
      ctx,
      `${photoHeaderText(ticket, photos.length)}${suffix}`,
      backToTicketKeyboard(ticketId),
      photos.slice(0, 10),
    );
  }

  private async showAdminPanel(ctx: BotContext): Promise<void> {
    if (!ctx.isAdmin) return;
    const stats = store.getStats();
    await this.reply(ctx, adminPanelText(stats), adminPanelKeyboard(stats));
  }

  private async showAdminList(ctx: BotContext, filter: AdminListFilter, page: number): Promise<void> {
    if (!ctx.isAdmin) return;
    const total = store.countTickets({ status: filter });
    const totalPages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const tickets = store.listTickets({
      status: filter,
      limit: LIST_PAGE_SIZE,
      offset: safePage * LIST_PAGE_SIZE,
    });
    const titles: Record<AdminListFilter, string> = {
      new: '🟡 Новые заявки',
      in_progress: '🔵 Заявки в работе',
      closed: '🟢 Закрытые заявки',
      all: '📚 Все заявки',
    };
    await this.reply(
      ctx,
      adminListText(titles[filter], tickets, safePage, totalPages, total),
      adminListKeyboard(
        tickets.map((ticket) => ({
          id: ticket.id,
          cabinet: ticket.cabinet,
          age: ticketAgeShort(ticket),
        })),
        filter,
        safePage,
        totalPages,
      ),
    );
  }

  // ── Notifications ────────────────────────────────────────────────────────

  private allAdminTargets(): Array<{ platform: Platform; externalId: number }> {
    const targets: Array<{ platform: Platform; externalId: number }> = [];
    for (const platform of ['max', 'telegram'] as const) {
      for (const externalId of adminIdsFor(platform)) targets.push({ platform, externalId });
    }
    return targets;
  }

  private async notifyAdminsNewTicket(ticket: TicketRow, photoCount: number): Promise<void> {
    const keyboard = this.openTicketKeyboard(ticket.id, true);
    await Promise.allSettled(
      this.allAdminTargets().map((target) =>
        this.sendPlatform(target.platform, target.externalId, newTicketAdminText(ticket, photoCount), keyboard),
      ),
    );
  }

  private async notifyAudience(
    ticket: TicketRow,
    text: string,
    keyboard?: Keyboard,
    photos?: AttachmentRow[],
    excludeUserId?: number,
  ): Promise<void> {
    const targets = new Map<string, { platform: Platform; externalId: number }>();

    if (ticket.assignee_id != null) {
      const identity = store.getIdentity(ticket.assignee_id);
      if (identity) {
        targets.set(`${identity.platform}:${identity.external_id}`, {
          platform: identity.platform,
          externalId: Number(identity.external_id),
        });
      }
    }

    if (targets.size === 0) {
      for (const target of this.allAdminTargets()) {
        targets.set(`${target.platform}:${target.externalId}`, target);
      }
    }

    if (excludeUserId != null) {
      const identity = store.getIdentity(excludeUserId);
      if (identity) targets.delete(`${identity.platform}:${identity.external_id}`);
    }

    await Promise.allSettled(
      [...targets.values()].map((target) =>
        this.sendPlatform(target.platform, target.externalId, text, keyboard, photos),
      ),
    );
  }

  private async notifyAuthorAboutComment(ticket: TicketRow, comment: CommentRow): Promise<void> {
    await this.sendToUser(
      ticket.user_id,
      commentNotificationText(ticket, comment),
      this.openTicketKeyboard(ticket.id),
      this.commentPhotos(comment),
    );
  }

  private async notifyCommentAudience(ticket: TicketRow, comment: CommentRow): Promise<void> {
    await this.notifyAudience(
      ticket,
      commentNotificationText(ticket, comment),
      this.openTicketKeyboard(ticket.id),
      this.commentPhotos(comment),
      comment.author_id ?? undefined,
    );
  }

  private commentPhotos(comment: CommentRow): AttachmentRow[] {
    return store.getAttachments(comment.ticket_id).filter((photo) => photo.comment_id === comment.id);
  }

  private openTicketKeyboard(ticketId: number, admin = false): Keyboard {
    return [
      [
        {
          text: '👁 Открыть заявку',
          payload: `${admin ? 'at' : 't'}:${ticketId}`,
        },
      ],
    ];
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private touchUser(platform: Platform, user: IncomingUser, chatId: number): BotContext {
    const isUserAdmin = isConfiguredAdmin(platform, user.externalId);
    const name = displayUserName(user);
    const userId = store.resolveUser(platform, user.externalId);
    store.upsertUser({
      userId,
      name,
      username: user.username ?? null,
      isAdmin: isUserAdmin,
    });
    return {
      userId,
      platform,
      externalId: user.externalId,
      chatId,
      name,
      username: user.username ?? null,
      isAdmin: isUserAdmin,
    };
  }

  private async requireOwnTicket(ctx: BotContext, ticketId: number | null): Promise<TicketRow | null> {
    if (!ticketId) {
      await this.reply(ctx, 'Заявка не найдена.');
      return null;
    }
    const ticket = store.getTicket(ticketId);
    if (!ticket) {
      await this.reply(ctx, 'Заявка не найдена.');
      return null;
    }
    if (ticket.user_id !== ctx.userId && !ctx.isAdmin) {
      await this.reply(ctx, '⛔ Это не ваша заявка.');
      return null;
    }
    return ticket;
  }

  private async downloadPhotos(ctx: BotContext, photos: IncomingPhoto[]): Promise<SavedPhoto[]> {
    if (!photos.length) return [];
    const transport = this.transports.get(ctx.platform);
    if (!transport?.enabled) return [];
    return transport.downloadPhotos(photos);
  }

  private async reply(
    ctx: BotContext,
    text: string,
    keyboard?: Keyboard,
    photos?: AttachmentRow[],
  ): Promise<void> {
    await this.sendPlatform(ctx.platform, ctx.externalId, text, keyboard, photos);
  }

  private async sendToUser(
    userId: number,
    text: string,
    keyboard?: Keyboard,
    photos?: AttachmentRow[],
  ): Promise<void> {
    const identity = store.getIdentity(userId);
    if (!identity) return;
    const externalId = Number.parseInt(identity.external_id, 10);
    if (!Number.isSafeInteger(externalId) || externalId <= 0) return;
    await this.sendPlatform(identity.platform, externalId, text, keyboard, photos);
  }

  private async sendPlatform(
    platform: Platform,
    externalId: number,
    text: string,
    keyboard?: Keyboard,
    photos?: AttachmentRow[],
  ): Promise<void> {
    const transport = this.transports.get(platform);
    if (!transport?.enabled) return;
    try {
      await transport.sendMessage(externalId, text, { keyboard, photos });
    } catch (error) {
      console.warn(
        `[bot] Не удалось отправить сообщение ${platform}:${externalId}:`,
        errorMessage(error),
      );
    }
  }
}

function ticketAgeShort(ticket: TicketListItem): string {
  const from = ticket.created_at;
  const to = ticket.status === 'closed' && ticket.closed_at ? ticket.closed_at : Date.now();
  const minutes = Math.floor((to - from) / 60_000);
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч`;
  return `${Math.floor(hours / 24)} д`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
