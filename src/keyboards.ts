export interface KeyboardButton {
  text: string;
  payload?: string;
  url?: string;
}

export type Keyboard = KeyboardButton[][];

const cb = (text: string, payload: string): KeyboardButton => ({ text, payload });

function keyboard(rows: KeyboardButton[][]): Keyboard {
  return rows.filter((row) => row.length > 0);
}

export function mainMenuKeyboard(admin: boolean, adminActive = 0): Keyboard {
  const rows: KeyboardButton[][] = [
    [cb('➕ Создать заявку', 'new')],
    [cb('📋 Мои заявки', 'my:0'), cb('ℹ️ Помощь', 'help')],
  ];
  if (admin) {
    rows.push([cb(adminActive > 0 ? `🛠 Админ-панель · ${adminActive}` : '🛠 Админ-панель', 'admin')]);
  }
  return keyboard(rows);
}

export function cancelKeyboard(): Keyboard {
  return keyboard([[cb('✖️ Отмена', 'cancel')]]);
}

export function buildingKeyboard(): Keyboard {
  return keyboard([
    [cb('🏫 Новый (Лабораторный Корпус)', 'bld:new')],
    [cb('🏛 Основной (Основное здание + Концертный зал)', 'bld:main')],
    [cb('✖️ Отмена', 'cancel')],
  ]);
}

export function afterCreateKeyboard(ticketId: number): Keyboard {
  return keyboard([
    [cb('👁 Открыть заявку', `t:${ticketId}`)],
    [cb('🏠 В меню', 'menu')],
  ]);
}

export function ticketKeyboard(
  ticketId: number,
  status: 'new' | 'in_progress' | 'closed',
  photoCount: number,
  backPayload = 'my:0',
): Keyboard {
  const rows: KeyboardButton[][] = [];
  if (status !== 'closed') {
    rows.push([cb('✏️ Редактировать', `edit:${ticketId}`), cb('➕ Добавить фото', `uphoto:${ticketId}`)]);
  }
  if (photoCount > 0) {
    rows.push([cb(`📷 Фото (${photoCount})`, `photos:${ticketId}`)]);
  }
  if (status !== 'closed') {
    rows.push([cb('✅ Закрыть заявку', `uclose:${ticketId}`)]);
  }
  rows.push([cb('⬅️ Назад', backPayload), cb('🏠 В меню', 'menu')]);
  return keyboard(rows);
}

export function editTicketKeyboard(ticketId: number): Keyboard {
  return keyboard([
    [cb('🏢 Изменить кабинет', `ecab:${ticketId}`), cb('📝 Изменить описание', `edesc:${ticketId}`)],
    [cb('⬅️ Назад к заявке', `t:${ticketId}`)],
  ]);
}

export function closeConfirmKeyboard(ticketId: number): Keyboard {
  return keyboard([
    [cb('✅ Да, закрыть', `uclose!:${ticketId}`)],
    [cb('⬅️ Нет, назад', `t:${ticketId}`)],
  ]);
}

export function closeReasonKeyboard(ticketId: number): Keyboard {
  return keyboard([
    [cb('⏭ Пропустить', `acloseskip:${ticketId}`)],
    [cb('✖️ Отмена', `at:${ticketId}`)],
  ]);
}

export function deleteConfirmKeyboard(ticketId: number): Keyboard {
  return keyboard([
    [cb('🗑 Да, удалить', `adel!:${ticketId}`)],
    [cb('⬅️ Нет, назад', `at:${ticketId}`)],
  ]);
}

export function assignTicketKeyboard(
  ticketId: number,
  assignees: Array<{ id: number; name: string }>,
): Keyboard {
  const rows: KeyboardButton[][] = assignees.map((assignee) => [
    cb(`👤 ${assignee.name}`, `aassignto:${ticketId}:${assignee.id}`),
  ]);
  rows.push([cb('⬅️ К заявке', `at:${ticketId}`), cb('🏠 В меню', 'menu')]);
  return keyboard(rows);
}

export function backToTicketKeyboard(ticketId: number): Keyboard {
  return keyboard([
    [cb('⬅️ К заявке', `t:${ticketId}`), cb('🏠 В меню', 'menu')],
  ]);
}

export function myTicketsKeyboard(
  tickets: Array<{ id: number; status: string; label: string }>,
  page: number,
  totalPages: number,
): Keyboard {
  const rows: KeyboardButton[][] = tickets.map((ticket) => [
    cb(`№${String(ticket.id).padStart(4, '0')} · ${ticket.label}`, `t:${ticket.id}`),
  ]);
  rows.push(pagination('my', page, totalPages));
  rows.push([cb('🏠 В меню', 'menu')]);
  return keyboard(rows);
}

export function adminPanelKeyboard(stats: {
  newCount: number;
  inProgressCount: number;
  closedToday: number;
  activeCount: number;
}): Keyboard {
  return keyboard([
    [cb(`🟡 Новые · ${stats.newCount}`, 'al:new:0'), cb(`🔵 В работе · ${stats.inProgressCount}`, 'al:in_progress:0')],
    [cb('🟢 Закрытые', 'al:closed:0'), cb('📚 Все заявки', 'al:all:0')],
    [cb('🏠 В меню', 'menu')],
  ]);
}

export function adminListKeyboard(
  tickets: Array<{ id: number; cabinet: string; age: string }>,
  filter: string,
  page: number,
  totalPages: number,
): Keyboard {
  const rows: KeyboardButton[][] = tickets.map((ticket) => [
    cb(
      `№${String(ticket.id).padStart(4, '0')} · каб. ${ticket.cabinet} · ${ticket.age}`,
      `at:${ticket.id}`,
    ),
  ]);
  rows.push(pagination(`al:${filter}`, page, totalPages));
  rows.push([cb('⬅️ В админ-панель', 'admin')]);
  return keyboard(rows);
}

export function adminTicketKeyboard(
  ticketId: number,
  status: 'new' | 'in_progress' | 'closed',
  photoCount: number,
  backPayload: string,
): Keyboard {
  const rows: KeyboardButton[][] = [];

  if (status === 'new') {
    rows.push([cb('▶️ Взять в работу', `atake:${ticketId}`), cb('💬 Комментарий', `acomment:${ticketId}`)]);
  } else if (status === 'in_progress') {
    rows.push([cb('💬 Комментарий', `acomment:${ticketId}`), cb('➕ Фото', `aphoto:${ticketId}`)]);
    rows.push([cb('✅ Закрыть заявку', `aclose:${ticketId}`)]);
  } else {
    rows.push([cb('🔁 Вернуть в работу', `areopen:${ticketId}`)]);
  }

  if (photoCount > 0) rows.push([cb(`📷 Фото (${photoCount})`, `photos:${ticketId}`)]);

  if (status === 'closed') {
    rows.push([cb('🗑 Удалить заявку', `adel:${ticketId}`)]);
  } else {
    rows.push([cb('👤 Назначить', `aassign:${ticketId}`), cb('🗑 Удалить', `adel:${ticketId}`)]);
  }

  rows.push([cb('⬅️ К списку', backPayload), cb('🏠 В меню', 'menu')]);
  return keyboard(rows);
}

function pagination(prefix: string, page: number, totalPages: number): KeyboardButton[] {
  if (totalPages <= 1) return [];
  const row: KeyboardButton[] = [];
  if (page > 0) row.push(cb('◀️', `${prefix}:${page - 1}`));
  row.push(cb(`${page + 1} / ${totalPages}`, 'noop'));
  if (page < totalPages - 1) row.push(cb('▶️', `${prefix}:${page + 1}`));
  return row;
}
