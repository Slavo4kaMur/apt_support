import { formatDateTime, formatDuration, formatShortDateTime, plural, ticketNumber } from './time.js';
import { ROLE_LABEL, STATUS_META } from './types.js';
import type { CommentRow, TicketDetail, TicketListItem, TicketRow } from './types.js';

export function shorten(text: string, limit = 120): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, limit - 1)}…`;
}

export function statusTitle(ticket: TicketRow): string {
  const meta = STATUS_META[ticket.status];
  return `${meta.emoji} ${meta.label}`;
}

export function ticketAge(ticket: TicketRow): string {
  if (ticket.status === 'closed' && ticket.closed_at) {
    return formatDuration(ticket.closed_at - ticket.created_at);
  }
  if (ticket.status === 'in_progress' && ticket.taken_at) {
    return formatDuration(Date.now() - ticket.taken_at);
  }
  return formatDuration(Date.now() - ticket.created_at);
}

export function welcomeText(name: string, admin: boolean): string {
  return [
    `👋 Здравствуйте, ${name}!`,
    '',
    'Это бот ИТ-отдела. Здесь можно сообщить о неисправности, попросить заменить картридж или задать вопрос по технике.',
    '',
    'Нажмите «Создать заявку» — я попрошу номер кабинета и описание проблемы.',
    admin ? '\n🛠 Вы администратор: заявки доступны в разделе «Админ-панель».' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function helpText(admin: boolean): string {
  const lines = [
    'ℹ️ Как работает бот',
    '',
    '1. Нажмите «Создать заявку».',
    '2. Укажите номер кабинета.',
    '3. Опишите проблему — можно сразу приложить фото.',
    '4. Следите за статусом в «Мои заявки». Когда заявку примут, вы увидите имя сотрудника ИТ-отдела.',
    '',
    'Пока заявка открыта, её можно редактировать, дополнять фото или закрыть.',
    '',
    'Команды:',
    '/start — главное меню',
    '/menu — главное меню',
    '/id — узнать свой ID',
    '/cancel — отменить текущее действие',
  ];
  if (admin) {
    lines.push(
      '',
      '🛠 Для администратора:',
      '/admin — панель заявок',
      'В карточке заявки можно взять её в работу, назначить исполнителя, написать комментарий, приложить фото, закрыть с отчётом о выполнении, вернуть в работу или удалить заявку.',
    );
  }
  return lines.join('\n');
}

export function askBuildingText(): string {
  return [
    '🏢 Шаг 1 из 4',
    '',
    'Выберите корпус:',
    '• Новый (лабораторный корпус)',
    '• Основной (основное здание + концертный зал)',
    '',
    'Чтобы отменить, нажмите «Отмена».',
  ].join('\n');
}

export function askCabinetText(building: string): string {
  return [
    '🚪 Шаг 2 из 4',
    '',
    `Корпус: ${building}`,
    '',
    'Напишите номер кабинета.',
    'Например: 214 или 3-12.',
    '',
    'Чтобы отменить, нажмите «Отмена».',
  ].join('\n');
}

export function askProblemText(cabinet: string, building: string): string {
  return [
    '📝 Шаг 3 из 4',
    '',
    `Корпус: ${building}`,
    `Кабинет: ${cabinet}`,
    '',
    'Опишите проблему: что случилось и что нужно сделать?',
    'Это обязательное поле — без описания заявку отправить нельзя.',
    'Можно сразу прикрепить фото к этому сообщению.',
  ].join('\n');
}

export function askContactText(cabinet: string, building: string): string {
  return [
    '📞 Шаг 4 из 4',
    '',
    `Корпус: ${building}`,
    `Кабинет: ${cabinet}`,
    '',
    'Укажите ваш номер телефона для связи.',
    'Например: +7 900 000-00-00',
    '',
    'Это обязательное поле.',
  ].join('\n');
}

export function ticketOutOfHoursText(): string {
  return [
    '⏰ Сейчас заявки не принимаются.',
    '',
    'Рабочие дни: понедельник–пятница.',
    'Время работы IT-отдела: 9:00–17:00.',
    'Подать заявку можно с 8:30 до 17:00.',
  ].join('\n');
}

export function ticketCreatedText(ticket: TicketRow, photoCount: number): string {
  return [
    `✅ Заявка ${ticketNumber(ticket.id)} создана`,
    '',
    `🏢 Кабинет: ${ticket.cabinet}`,
    ticket.contact_phone ? `📞 Телефон: ${ticket.contact_phone}` : '',
    `🕒 Создана: ${formatDateTime(ticket.created_at)}`,
    `📌 Статус: ${statusTitle(ticket)}`,
    photoCount > 0 ? `📷 Фото: ${photoCount}` : '',
    '',
    'Заявка передана администраторам ИТ-отдела. Как только её примут в работу, вы получите уведомление.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function ticketDetailText(
  detail: TicketDetail,
  options: { admin: boolean; backHint?: string } = { admin: false },
): string {
  const ticket = detail;
  const ageLabel =
    ticket.status === 'closed' ? 'В работе была' : ticket.status === 'in_progress' ? 'В работе' : 'Ожидает';
  const lines: string[] = [
    `${statusTitle(ticket)} · Заявка ${ticketNumber(ticket.id)}`,
    '',
    `🏢 Кабинет: ${ticket.cabinet}`,
    `👤 Автор: ${ticket.user_name}`,
    ticket.contact_phone ? `📞 Телефон: ${ticket.contact_phone}` : '',
    `🕒 Создана: ${formatDateTime(ticket.created_at)}`,
    `⏳ ${ageLabel}: ${ticketAge(ticket)}`,
  ];

  if (ticket.assignee_name) {
    lines.push(
      `🔧 Принял(а): ${ticket.assignee_name}${ticket.taken_at ? ` · ${formatShortDateTime(ticket.taken_at)}` : ''}`,
    );
  } else if (ticket.status !== 'closed') {
    lines.push('🔧 Принял(а): пока никто');
  }

  if (ticket.status === 'closed') {
    lines.push(
      `✅ Закрыта: ${ticket.closed_at ? formatDateTime(ticket.closed_at) : '—'}${ticket.closed_by_name ? ` · ${ticket.closed_by_name}` : ''}`,
    );
    if (ticket.close_reason) lines.push(`📌 Что сделано: ${ticket.close_reason}`);
  }

  lines.push('', '📝 Проблема:', ticket.problem);

  if (detail.photos.length > 0) {
    lines.push('', `📷 Фото к заявке: ${detail.photos.length}`);
  }

  const visibleComments = detail.comments.filter((comment) => comment.kind !== 'status');
  if (visibleComments.length > 0) {
    lines.push('', '💬 История:');
    for (const comment of visibleComments.slice(-6)) {
      const role = comment.role === 'admin' ? 'ИТ-отдел' : comment.role === 'user' ? 'Автор' : 'Система';
      const text = comment.kind === 'resolution' ? `✅ ${comment.text}` : comment.text;
      lines.push(`${formatShortDateTime(comment.created_at)} · ${comment.author_name} (${role}): ${shorten(text, 220)}`);
    }
    if (visibleComments.length > 6) {
      lines.push(`… и ещё ${visibleComments.length - 6} ${plural(visibleComments.length - 6, ['сообщение', 'сообщения', 'сообщений'])}`);
    }
  }

  if (options.admin) {
    const identity = detail.author_identity;
    const id = identity
      ? `${identity.platform === 'max' ? 'MAX' : 'Telegram'}: ${identity.external_id}`
      : String(ticket.user_id);
    lines.push('', `🆔 ID автора: ${id}`);
  }

  return lines.join('\n');
}

export function myTicketsText(
  tickets: TicketListItem[],
  page: number,
  totalPages: number,
  total: number,
): string {
  if (tickets.length === 0) {
    return [
      '📋 Мои заявки',
      '',
      'У вас пока нет заявок.',
      '',
      'Нажмите «Создать заявку», если что-то сломалось или нужен картридж.',
    ].join('\n');
  }

  const lines = [
    `📋 Мои заявки · стр. ${page + 1} из ${Math.max(1, totalPages)}`,
    `Всего: ${total} ${plural(total, ['заявка', 'заявки', 'заявок'])}`,
    '',
  ];
  for (const ticket of tickets) {
    lines.push(
      `${statusTitle(ticket)} · ${ticketNumber(ticket.id)} · каб. ${ticket.cabinet} · ${ticketAge(ticket)}`,
      `   ${shorten(ticket.problem, 90)}`,
      '',
    );
  }
  lines.push('Нажмите на заявку, чтобы открыть её.');
  return lines.join('\n');
}

export function adminPanelText(stats: {
  newCount: number;
  inProgressCount: number;
  closedToday: number;
  activeCount: number;
}): string {
  return [
    '🛠 Админ-панель ИТ-отдела',
    '',
    `🟡 Новых: ${stats.newCount}`,
    `🔵 В работе: ${stats.inProgressCount}`,
    `✅ Закрыто сегодня: ${stats.closedToday}`,
    `📚 Активных всего: ${stats.activeCount}`,
    '',
    'Выберите раздел:',
  ].join('\n');
}

export function adminListText(
  title: string,
  tickets: TicketListItem[],
  page: number,
  totalPages: number,
  total: number,
): string {
  if (tickets.length === 0) {
    return [title, '', 'В этом разделе заявок нет.'].join('\n');
  }
  const lines = [
    `${title} · стр. ${page + 1} из ${Math.max(1, totalPages)}`,
    `Всего: ${total} ${plural(total, ['заявка', 'заявки', 'заявок'])}`,
    '',
  ];
  for (const ticket of tickets) {
    const assignee = ticket.assignee_name ? ` · 🔧 ${ticket.assignee_name}` : '';
    lines.push(
      `${statusTitle(ticket)} · ${ticketNumber(ticket.id)} · каб. ${ticket.cabinet} · ${ticketAge(ticket)}${assignee}`,
      `   ${ticket.user_name}: ${shorten(ticket.problem, 90)}`,
      '',
    );
  }
  lines.push('Нажмите на заявку, чтобы открыть карточку и изменить статус.');
  return lines.join('\n');
}

export function takenNotificationText(ticket: TicketRow, adminName: string): string {
  return [
    `🔵 Ваша заявка ${ticketNumber(ticket.id)} принята в работу`,
    '',
    `👨‍🔧 Принял(а): ${adminName}`,
    `🕒 ${formatDateTime(ticket.taken_at ?? Date.now())}`,
    `🏢 Кабинет: ${ticket.cabinet}`,
    '',
    'Статус можно проверить в разделе «Мои заявки».',
  ].join('\n');
}

export function commentNotificationText(ticket: TicketRow, comment: CommentRow): string {
  return [
    `💬 Новое сообщение по заявке ${ticketNumber(ticket.id)}`,
    '',
    `👤 ${comment.author_name} (${ROLE_LABEL[comment.role]})`,
    `🕒 ${formatDateTime(comment.created_at)}`,
    '',
    comment.text || '📷 Прикреплено фото',
  ].join('\n');
}

export function closedNotificationText(ticket: TicketRow): string {
  return [
    `✅ Заявка ${ticketNumber(ticket.id)} закрыта`,
    '',
    `👨‍🔧 Закрыл(а): ${ticket.closed_by_name ?? 'ИТ-отдел'}`,
    `🕒 ${formatDateTime(ticket.closed_at ?? Date.now())}`,
    ticket.close_reason ? `\n📌 Что сделано:\n${ticket.close_reason}` : '',
    '',
    'Если проблема осталась, создайте новую заявку или напишите нам.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function newTicketAdminText(ticket: TicketRow, photoCount: number): string {
  return [
    `🚨 Новая заявка ${ticketNumber(ticket.id)}`,
    '',
    `🏢 Кабинет: ${ticket.cabinet}`,
    `👤 Автор: ${ticket.user_name}`,
    ticket.contact_phone ? `📞 Телефон: ${ticket.contact_phone}` : '',
    `🕒 Создана: ${formatDateTime(ticket.created_at)}`,
    photoCount > 0 ? `📷 Фото: ${photoCount}` : '',
    '',
    `📝 ${shorten(ticket.problem, 700)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function userEditedNotificationText(ticket: TicketRow, what: string): string {
  return [
    `✏️ Автор изменил(а) заявку ${ticketNumber(ticket.id)}`,
    '',
    `🏢 Кабинет: ${ticket.cabinet}`,
    `Изменено: ${what}`,
    '',
    shorten(ticket.problem, 500),
  ].join('\n');
}

export function photoHeaderText(ticket: TicketRow, count: number): string {
  return `📷 Фото по заявке ${ticketNumber(ticket.id)} · ${count} ${plural(count, ['фото', 'фото', 'фото'])}`;
}

export function adminCommentHint(ticket: TicketRow): string {
  return [
    `💬 Комментарий к заявке ${ticketNumber(ticket.id)}`,
    '',
    'Напишите сообщение для автора. Можно приложить фото.',
    'Сообщение увидит автор заявки.',
  ].join('\n');
}

export function closeReasonHint(ticket: TicketRow): string {
  return [
    `✅ Закрытие заявки ${ticketNumber(ticket.id)}`,
    '',
    'Напишите, что было сделано. Этот отчёт увидит автор заявки.',
    'Можно приложить фото. Или нажмите «Пропустить».',
  ].join('\n');
}

export function reopenNotificationText(ticket: TicketRow): string {
  return [
    `🔁 Заявка ${ticketNumber(ticket.id)} возвращена в работу`,
    '',
    'Статус снова «В работе». Мы свяжемся с вами при необходимости.',
  ].join('\n');
}

export function deleteConfirmText(ticket: TicketRow): string {
  return [
    `🗑 Удалить заявку ${ticketNumber(ticket.id)}?`,
    '',
    `🏢 Кабинет: ${ticket.cabinet}`,
    `📝 ${shorten(ticket.problem, 240)}`,
    '',
    'Заявка, комментарии и фото будут удалены без возможности восстановления.',
  ].join('\n');
}

export function assignmentNotificationText(ticket: TicketRow, assigneeName: string, actorName: string): string {
  return [
    `👤 Вам назначена заявка ${ticketNumber(ticket.id)}`,
    '',
    `Назначил(а): ${actorName}`,
    `🕒 ${formatDateTime(ticket.taken_at ?? Date.now())}`,
    `🏢 Кабинет: ${ticket.cabinet}`,
    `📝 ${shorten(ticket.problem, 300)}`,
    '',
    'Откройте заявку, чтобы написать автору или закрыть её.',
  ].join('\n');
}
