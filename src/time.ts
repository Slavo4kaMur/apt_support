import { config } from './config.js';

const WORK_START_MINUTE = 9 * 60; // 09:00
const WORK_END_MINUTE = 17 * 60; // 17:00
const SUBMIT_START_MINUTE = 8 * 60 + 30; // 08:30
const SUBMIT_END_MINUTE = 17 * 60; // 17:00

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

const weekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: config.timezone,
  weekday: 'short',
});

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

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

function zonedParts(ms: number) {
  const parts = partsFormatter.formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((item) => item.type === type);
    return part ? Number.parseInt(part.value, 10) : 0;
  };
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

function localDayIndex(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function weekdayIndex(localDay: number): number {
  // 1970-01-01 was Thursday (ISO 4). 1=Mon..7=Sun.
  return ((localDay + 3) % 7) + 1;
}

function isWorkdayIndex(dayIndex: number): boolean {
  return dayIndex >= 1 && dayIndex <= 5;
}

function tzOffsetMs(utcMs: number): number {
  const p = zonedParts(utcMs);
  const wallClockNow = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallClockNow - Math.floor(utcMs / 1000) * 1000;
}

function localDayStartUtc(localDay: number): number {
  const base = localDay * 86_400_000;
  const offset = tzOffsetMs(base);
  // For fixed-offset zones this is exact; for DST zones it's stable enough for business-hour math.
  return base - tzOffsetMs(base - offset);
}

function minutesOfDay(ms: number): number {
  const p = zonedParts(ms);
  return p.hour * 60 + p.minute + p.second / 60;
}

export function isWithinWorkingSubmitWindow(ms = Date.now()): boolean {
  const p = zonedParts(ms);
  const day = localDayIndex(p.year, p.month, p.day);
  if (!isWorkdayIndex(weekdayIndex(day))) return false;
  const minutes = p.hour * 60 + p.minute;
  // Приём заявок: 8:30-17:00 включительно, только пн-пт.
  return minutes >= SUBMIT_START_MINUTE && minutes <= SUBMIT_END_MINUTE;
}

export function workingHoursText(): string {
  return 'Рабочие дни: понедельник–пятница.\nВремя работы IT-отдела: 9:00–17:00.\nПодать заявку можно с 8:30 до 17:00.';
}

/**
 * Рабочее время между двумя метками (мс), только пн-пт 09:00–17:00 по TIMEZONE.
 * Нерабочие вечера, ночи и выходные не учитываются.
 */
export function workingDurationMs(fromMs: number, toMs: number): number {
  if (toMs <= fromMs) return 0;
  const start = zonedParts(fromMs);
  const end = zonedParts(toMs);
  const startDay = localDayIndex(start.year, start.month, start.day);
  const endDay = localDayIndex(end.year, end.month, end.day);
  const workWindowMs = (WORK_END_MINUTE - WORK_START_MINUTE) * 60_000;
  if (workWindowMs <= 0) return 0;

  let total = 0;
  for (let day = startDay; day <= endDay; day++) {
    if (!isWorkdayIndex(weekdayIndex(day))) continue;
    const dayStartUtc = localDayStartUtc(day);
    const workStartUtc = dayStartUtc + WORK_START_MINUTE * 60_000;
    const workEndUtc = dayStartUtc + WORK_END_MINUTE * 60_000;
    const left = Math.max(fromMs, workStartUtc);
    const right = Math.min(toMs, workEndUtc);
    if (right > left) total += right - left;
  }
  return total;
}

export function ticketNumber(id: number): string {
  return `#${String(id).padStart(4, '0')}`;
}
