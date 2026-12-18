import { config } from './config.js';

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: config.timezone,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const shortDateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: config.timezone,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const timeFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: config.timezone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: config.timezone,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  weekday: 'long',
});

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.timezone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatDateTime(ms: number): string {
  return dateTimeFormatter.format(new Date(ms));
}

export function formatShortDateTime(ms: number): string {
  return shortDateTimeFormatter.format(new Date(ms));
}

export function formatTime(ms: number): string {
  return timeFormatter.format(new Date(ms));
}

export function formatDate(ms: number): string {
  return dateFormatter.format(new Date(ms));
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return 'только что';

  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const totalHours = Math.floor(totalMinutes / 60);
  const hours = totalHours % 24;
  const days = Math.floor(totalHours / 24);

  if (days > 0) {
    return hours > 0 ? `${days} д ${hours} ч` : `${days} д`;
  }
  if (totalHours > 0) {
    return minutes > 0 ? `${totalHours} ч ${minutes} мин` : `${totalHours} ч`;
  }
  return `${totalMinutes} мин`;
}

export function formatDurationClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function plural(n: number, forms: [string, string, string]): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

export function startOfDay(ms: number): number {
  const parts = partsFormatter.formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((item) => item.type === type);
    return part ? Number.parseInt(part.value, 10) : 0;
  };

  const wallClockAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), 0, 0, 0);
  const wallClockNow = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  const offset = wallClockNow - Math.floor(ms / 1000) * 1000;
  return wallClockAsUtc - offset;
}

export function isWithinWorkingSubmitWindow(ms = Date.now()): boolean {
  const parts = partsFormatter.formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((item) => item.type === type);
    return part ? Number.parseInt(part.value, 10) : 0;
  };
  const minutes = get('hour') * 60 + get('minute');
  // Приём заявок: 8:30-17:00 включительно
  return minutes >= 8 * 60 + 30 && minutes <= 17 * 60;
}

export function workingHoursText(): string {
  return 'Время работы IT-отдела: 9:00–17:00.\nПодать заявку можно с 8:30 до 17:00.';
}

export function ticketNumber(id: number): string {
  return `#${String(id).padStart(4, '0')}`;
}
