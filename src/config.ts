import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import type { Platform } from './types.js';

function str(name: string, fallback = ''): string {
  const value = process.env[name];
  return value === undefined ? fallback : value.trim();
}

function int(name: string, fallback: number): number {
  const raw = str(name);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function idList(name: string): number[] {
  return str(name)
    .split(/[\s,;]+/)
    .map((part) => Number.parseInt(part, 10))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

function idListWithFallback(name: string, fallbackName: string): number[] {
  const primary = idList(name);
  return primary.length > 0 ? primary : idList(fallbackName);
}

const root = process.cwd();
const dataDir = path.resolve(root, str('DATA_DIR', './data'));
const pageSize = Math.max(1, Math.min(24, int('DASHBOARD_PAGE_SIZE', 6)));
const rotateSeconds = Math.max(3, Math.min(300, int('DASHBOARD_ROTATE_SECONDS', 12)));

// Дополнительные администраторы MAX, которые должны работать без правки .env на сервере.
// Остальные ID задаются в MAX_ADMIN_IDS (или ADMIN_IDS для совместимости).
const builtinMaxAdminIds = [664479522];

export const config = {
  root,
  max: {
    token: str('MAX_BOT_TOKEN'),
    apiUrl: str('MAX_API_URL', 'https://platform-api2.max.ru').replace(/\/+$/, ''),
    // MAX_ADMIN_IDS — актуальное имя. ADMIN_IDS оставлено для совместимости.
    adminIds: new Set<number>([...idListWithFallback('MAX_ADMIN_IDS', 'ADMIN_IDS'), ...builtinMaxAdminIds]),
  },
  telegram: {
    token: str('TELEGRAM_BOT_TOKEN'),
    apiUrl: str('TELEGRAM_API_URL', 'https://api.telegram.org').replace(/\/+$/, ''),
    adminIds: new Set<number>(idList('TELEGRAM_ADMIN_IDS')),
  },
  port: int('PORT', 3000),
  tvPort: int('TV_PORT', 3001),
  tvNewYearPort: int('TV_NEWYEAR_PORT', 3002),
  host: str('HOST', '0.0.0.0'),
  dashboard: {
    title: str('DASHBOARD_TITLE', 'ИТ-заявки') || 'ИТ-заявки',
    subtitle: str('DASHBOARD_SUBTITLE', 'Service Desk') || 'Service Desk',
    password: str('DASHBOARD_PASSWORD'),
    pageSize,
    rotateMs: rotateSeconds * 1000,
  },

  webAdmin: {
    password: str('WEB_ADMIN_PASSWORD'),
    sessionSecret: str('WEB_SESSION_SECRET', 'itdesk-session-secret'),
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  },
  timezone: str('TIMEZONE', 'Europe/Moscow') || 'Europe/Moscow',
  dataDir,
  uploadDir: path.join(dataDir, 'uploads'),
  // Храним звуки в data/, чтобы автообновление (которое всегда сохраняет data/) не стирало mp3.
  soundsDir: path.join(dataDir, 'sounds'),
  legacySoundsDir: path.join(root, 'sounds'),
  dbPath: path.join(dataDir, 'it-desk.db'),
} as const;

function migrateLegacySounds(): void {
  try {
    if (!fs.existsSync(config.legacySoundsDir)) return;
    for (const name of fs.readdirSync(config.legacySoundsDir)) {
      if (!/\.mp3$/i.test(name) || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.mp3$/i.test(name)) continue;
      const from = path.join(config.legacySoundsDir, name);
      const to = path.join(config.soundsDir, name);
      if (fs.existsSync(to)) continue;
      const stat = fs.statSync(from);
      if (!stat.isFile()) continue;
      fs.copyFileSync(from, to);
    }
  } catch {
    // Не мешаем запуску, если миграция не удалась.
  }
}

export function ensureDataDirs(): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadDir, { recursive: true });
  fs.mkdirSync(config.soundsDir, { recursive: true });
  fs.mkdirSync(config.legacySoundsDir, { recursive: true });
  migrateLegacySounds();
}

export function adminIdsFor(platform: Platform): readonly number[] {
  return platform === 'max' ? [...config.max.adminIds] : [...config.telegram.adminIds];
}

export function isAdmin(platform: Platform, externalId: number): boolean {
  return platform === 'max' ? config.max.adminIds.has(externalId) : config.telegram.adminIds.has(externalId);
}

export function adminTotal(): number {
  return config.max.adminIds.size + config.telegram.adminIds.size;
}
