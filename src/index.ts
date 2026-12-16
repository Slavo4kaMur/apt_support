import { adminTotal, config, ensureDataDirs } from './config.js';
import { closeDb, initDb } from './db.js';
import { ItDeskBot } from './bot.js';
import { MaxClient, MaxTransport } from './max.js';
import { TelegramClient, TelegramTransport } from './telegram.js';
import { startWebServer } from './server.js';

async function main(): Promise<void> {
  ensureDataDirs();
  initDb();

  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  ИТ-заявки · боты MAX и Telegram + табло');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  if (!config.max.token) {
    console.warn('[bot] MAX_BOT_TOKEN не задан. Бот MAX не запущен.');
  }
  if (!config.telegram.token) {
    console.warn('[bot] TELEGRAM_BOT_TOKEN не задан. Бот Telegram не запущен.');
  }
  if (!config.max.token && !config.telegram.token) {
    console.warn('[bot] Ни один бот не настроен — сайт продолжит работать.');
    console.warn('[bot] Скопируйте .env.example в .env и укажите хотя бы один токен.');
  }
  if (adminTotal() === 0) {
    console.warn('[bot] Списки администраторов пусты: никто не сможет управлять заявками.');
    console.warn('[bot] Напишите боту /id и добавьте ID в MAX_ADMIN_IDS или TELEGRAM_ADMIN_IDS.');
  } else {
    console.log(
      `[bot] Администраторов: MAX ${config.max.adminIds.size}, Telegram ${config.telegram.adminIds.size}`,
    );
  }

  const maxTransport = new MaxTransport(new MaxClient(config.max.token, config.max.apiUrl));
  const telegramTransport = new TelegramTransport(
    new TelegramClient(config.telegram.token, config.telegram.apiUrl),
  );
  const bot = new ItDeskBot([maxTransport, telegramTransport]);
  const servers = await startWebServer();

  const shutdown = (signal: string) => {
    console.log(`\n[app] Получен ${signal}, останавливаемся…`);
    bot.stop();
    servers.main.close();
    servers.tv?.close();
    servers.tvNewYear?.close();
    closeDb();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  if (maxTransport.enabled || telegramTransport.enabled) {
    await bot.start();
  } else {
    // Сайт должен работать и без ботов: держим процесс живым.
    await new Promise<void>(() => undefined);
  }
}

main().catch((error) => {
  console.error('[app] Не удалось запустить приложение:', error);
  process.exit(1);
});
