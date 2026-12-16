import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { getAttachment } from './db.js';
import { absoluteMediaPath, saveImageBuffer } from './media.js';
import type { SavedPhoto } from './media.js';
import type { Keyboard } from './keyboards.js';
import type { AttachmentRow } from './types.js';
import type { BotEvent, BotTransport, IncomingPhoto, IncomingUser, SendOptions } from './transport.js';

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramDocument {
  file_id: string;
  file_unique_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
  media_group_id?: string;
  /** Внутреннее поле: все фото альбома, собранные из нескольких обновлений. */
  album_photos?: TelegramPhotoSize[];
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface ApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

interface TelegramFile {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
  file_path?: string;
}

interface SentMessage {
  message_id: number;
  photo?: TelegramPhotoSize[];
}

export class TelegramApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'unknown') {
    super(message);
    this.name = 'TelegramApiError';
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function clampText(text: string, limit = 4000): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}

function toIncomingUser(user: TelegramUser): IncomingUser {
  return {
    externalId: user.id,
    firstName: user.first_name,
    lastName: user.last_name ?? null,
    username: user.username ?? null,
  };
}

type TelegramKeyboardButton =
  | { text: string; url: string }
  | { text: string; callback_data: string };

function toTelegramKeyboard(keyboard: Keyboard): { inline_keyboard: TelegramKeyboardButton[][] } {
  return {
    inline_keyboard: keyboard.map((row) =>
      row.map((button) =>
        button.url
          ? { text: button.text, url: button.url }
          : { text: button.text, callback_data: (button.payload ?? 'noop').slice(0, 64) },
      ),
    ),
  };
}

function telegramPhotos(message: TelegramMessage): IncomingPhoto[] {
  const photos: IncomingPhoto[] = [];
  const album = message.album_photos?.length ? message.album_photos : [];
  if (album.length > 0) {
    for (const size of album) {
      photos.push({ kind: 'telegram', fileId: size.file_id, fileUniqueId: size.file_unique_id });
    }
  } else {
    const largest = message.photo?.at(-1);
    if (largest) {
      photos.push({ kind: 'telegram', fileId: largest.file_id, fileUniqueId: largest.file_unique_id });
    }
  }
  if (message.document?.mime_type?.startsWith('image/')) {
    photos.push({
      kind: 'telegram',
      fileId: message.document.file_id,
      fileUniqueId: message.document.file_unique_id,
      mime: message.document.mime_type,
    });
  }
  return photos.slice(0, 12);
}

/** Telegram присылает альбом как несколько сообщений с общим media_group_id. */
function mergeAlbums(updates: TelegramUpdate[]): TelegramUpdate[] {
  const merged: TelegramUpdate[] = [];
  const albumIndex = new Map<string, number>();

  for (const update of updates) {
    const message = update.message;
    if (!message?.media_group_id) {
      merged.push(update);
      continue;
    }

    const key = `${message.chat.id}:${message.media_group_id}`;
    const existingIndex = albumIndex.get(key);
    const largest = message.photo?.at(-1);

    if (existingIndex == null) {
      albumIndex.set(key, merged.length);
      merged.push({
        ...update,
        message: {
          ...message,
          album_photos: largest ? [largest] : [],
        },
      });
      continue;
    }

    const target = merged[existingIndex]?.message;
    if (!target) continue;
    if (largest) target.album_photos = [...(target.album_photos ?? []), largest];
  }

  return merged;
}

export class TelegramClient {
  private readonly token: string;
  private readonly apiUrl: string;
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly lastSend = new Map<string, number>();

  constructor(token: string, apiUrl: string) {
    this.token = token;
    this.apiUrl = apiUrl.replace(/\/+$/, '');
  }

  get enabled(): boolean {
    return Boolean(this.token);
  }

  private async request<T>(
    method: string,
    payload: Record<string, unknown> | FormData,
    timeoutMs = 30_000,
  ): Promise<T> {
    const url = `${this.apiUrl}/bot${this.token}/${method}`;
    let lastError: unknown;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const init: RequestInit = { method: 'POST' };
        if (payload instanceof FormData) {
          init.body = payload;
        } else {
          init.headers = { 'Content-Type': 'application/json' };
          init.body = JSON.stringify(payload);
        }

        const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        const raw = await response.text();
        let parsed: ApiResponse<T> | null = null;
        if (raw) {
          try {
            parsed = JSON.parse(raw) as ApiResponse<T>;
          } catch {
            parsed = null;
          }
        }

        if (response.ok && parsed?.ok) return parsed.result as T;

        const status = parsed?.error_code ?? response.status;
        const description = parsed?.description || `Telegram API вернул HTTP ${response.status}`;
        const error = new TelegramApiError(description, status, description);

        if ((status === 429 || status >= 500) && attempt < 2) {
          const retryAfter = parsed?.parameters?.retry_after;
          await sleep(
            typeof retryAfter === 'number'
              ? Math.min(retryAfter * 1000, 10_000)
              : 1000 * (attempt + 1),
          );
          lastError = error;
          continue;
        }
        throw error;
      } catch (error) {
        lastError = error;
        const retryable =
          error instanceof TelegramApiError ? error.status === 429 || error.status >= 500 : true;
        if (!retryable || attempt >= 2) throw error;
        await sleep(1000 * (attempt + 1));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Не удалось выполнить запрос к Telegram Bot API');
  }

  private enqueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const task = previous.then(async () => {
      const last = this.lastSend.get(key) ?? 0;
      // Telegram ограничивает ~1 msg/sec в чат; 250мс даёт отзывчивый UI и запас под ретраи.
      const wait = Math.max(0, 250 - (Date.now() - last));
      if (wait > 0) await sleep(wait);
      this.lastSend.set(key, Date.now());
      return fn();
    });
    this.queues.set(
      key,
      task.catch(() => undefined),
    );
    return task;
  }

  async getMe(): Promise<TelegramUser> {
    return this.request<TelegramUser>('getMe', {});
  }

  async getUpdates(offset: number, timeoutSeconds = 30): Promise<TelegramUpdate[]> {
    return this.request<TelegramUpdate[]>(
      'getUpdates',
      {
        offset,
        timeout: timeoutSeconds,
        allowed_updates: ['message', 'callback_query'],
      },
      (timeoutSeconds + 20) * 1000,
    );
  }

  async sendText(chatId: number, text: string, keyboard?: Keyboard): Promise<void> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: clampText(text),
      disable_web_page_preview: true,
    };
    if (keyboard) payload.reply_markup = toTelegramKeyboard(keyboard);
    await this.enqueue(`chat:${chatId}`, () => this.request('sendMessage', payload));
  }

  async sendPhoto(
    chatId: number,
    attachment: AttachmentRow,
    cachedFileId: string | null,
    caption?: string,
    keyboard?: Keyboard,
  ): Promise<TelegramPhotoSize | null> {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (caption) form.append('caption', clampText(caption, 1024));
    if (keyboard) form.append('reply_markup', JSON.stringify(toTelegramKeyboard(keyboard)));

    if (cachedFileId) {
      form.append('photo', cachedFileId);
    } else {
      const buffer = await fs.readFile(absoluteMediaPath(attachment));
      form.append('photo', new Blob([buffer], { type: attachment.mime }), path.basename(attachment.file_path));
    }

    const result = await this.enqueue(`chat:${chatId}`, () =>
      this.request<SentMessage>('sendPhoto', form, 120_000),
    );
    return result.photo?.at(-1) ?? null;
  }

  async sendMediaGroup(
    chatId: number,
    attachments: AttachmentRow[],
    cachedIds: Array<string | null>,
    caption?: string,
    keyboard?: Keyboard,
  ): Promise<Array<TelegramPhotoSize | null>> {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (keyboard) form.append('reply_markup', JSON.stringify(toTelegramKeyboard(keyboard)));

    const media: Array<Record<string, unknown>> = [];
    for (let index = 0; index < attachments.length; index += 1) {
      const attachment = attachments[index]!;
      const cached = cachedIds[index] ?? null;
      if (cached) {
        media.push({ type: 'photo', media: cached, ...(index === 0 && caption ? { caption: clampText(caption, 1024) } : {}) });
        continue;
      }
      const field = `photo${index}`;
      const buffer = await fs.readFile(absoluteMediaPath(attachment));
      form.append(field, new Blob([buffer], { type: attachment.mime }), path.basename(attachment.file_path));
      media.push({
        type: 'photo',
        media: `attach://${field}`,
        ...(index === 0 && caption ? { caption: clampText(caption, 1024) } : {}),
      });
    }

    form.append('media', JSON.stringify(media));
    const result = await this.enqueue(`chat:${chatId}`, () =>
      this.request<SentMessage[]>('sendMediaGroup', form, 120_000),
    );
    return result.map((message) => message.photo?.at(-1) ?? null);
  }

  async answerCallbackQuery(callbackId: string, text?: string): Promise<void> {
    const payload: Record<string, unknown> = { callback_query_id: callbackId };
    if (text) payload.text = clampText(text, 200);
    await this.request('answerCallbackQuery', payload, 15_000);
  }

  async getFile(fileId: string): Promise<TelegramFile> {
    return this.request<TelegramFile>('getFile', { file_id: fileId }, 30_000);
  }

  async downloadFile(filePath: string): Promise<Buffer> {
    const url = `${this.apiUrl}/file/bot${this.token}/${filePath}`;
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        if (!response.ok) {
          throw new TelegramApiError(
            `Не удалось скачать файл из Telegram (HTTP ${response.status})`,
            response.status,
            'download_failed',
          );
        }
        return Buffer.from(await response.arrayBuffer());
      } catch (error) {
        lastError = error;
        if (attempt < 2) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Не удалось скачать файл из Telegram');
  }
}

export class TelegramTransport implements BotTransport {
  readonly platform = 'telegram' as const;
  readonly title = 'Telegram';
  private running = false;

  constructor(private readonly client: TelegramClient) {}

  get enabled(): boolean {
    return this.client.enabled;
  }

  async getMe(): Promise<string | null> {
    const me = await this.client.getMe();
    return [me.first_name, me.last_name].filter(Boolean).join(' ') || `@${me.username ?? me.id}`;
  }

  async startPolling(handler: (event: BotEvent) => Promise<void>): Promise<void> {
    if (!this.enabled) {
      console.warn('[bot] TELEGRAM_BOT_TOKEN не задан — бот Telegram отключён.');
      return;
    }

    this.running = true;
    const stored = store.getMeta('telegram_offset');
    let offset = stored && Number.isFinite(Number(stored)) ? Number(stored) : 0;
    let backoff = 1000;

    const me = await this.client.getMe().catch((error) => {
      console.error('[bot] Не удалось проверить токен Telegram:', errorMessage(error));
      return null;
    });
    if (me) {
      console.log(`[bot] Telegram: подключён как ${me.first_name ?? me.username} (id ${me.id}).`);
    }

    while (this.running) {
      try {
        const updates = await this.client.getUpdates(offset, 30);
        for (const update of updates) {
          offset = Math.max(offset, update.update_id + 1);
          store.setMeta('telegram_offset', String(offset));
        }
        for (const update of mergeAlbums(updates)) {
          await this.dispatch(update, handler);
        }
        backoff = 1000;
      } catch (error) {
        if (!this.running) break;
        const message = errorMessage(error);
        if (error instanceof TelegramApiError && error.status === 401) {
          console.error('[bot] Telegram отклонил токен (401). Проверьте TELEGRAM_BOT_TOKEN.');
        } else if (error instanceof TelegramApiError && error.status === 409) {
          console.error('[bot] Telegram: конфликт getUpdates (409). Возможно, запущен второй экземпляр бота.');
        } else {
          console.error(`[bot] Telegram: ошибка получения обновлений: ${message}`);
        }
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  stop(): void {
    this.running = false;
  }

  async sendMessage(externalId: number, text: string, options: SendOptions = {}): Promise<void> {
    const photos = options.photos ?? [];
    if (photos.length === 0) {
      await this.client.sendText(externalId, text, options.keyboard);
      return;
    }

    const caption = text.length > 0 && text.length <= 1024 ? text : undefined;
    try {
      await this.sendPhotos(externalId, photos, caption, caption ? options.keyboard : undefined);
    } catch (error) {
      console.warn('[bot] Telegram: не удалось отправить фото, отправляю текст отдельно:', errorMessage(error));
      if (text) await this.client.sendText(externalId, text, options.keyboard);
      return;
    }

    if (!caption && text) {
      await this.client.sendText(externalId, text, options.keyboard);
    }
  }

  async answerCallback(callbackId: string): Promise<void> {
    await this.client.answerCallbackQuery(callbackId);
  }

  async downloadPhotos(photos: IncomingPhoto[]): Promise<SavedPhoto[]> {
    const saved: SavedPhoto[] = [];
    for (const photo of photos.slice(0, 12)) {
      if (photo.kind !== 'telegram' || !photo.fileId) continue;
      try {
        const file = await this.client.getFile(photo.fileId);
        if (!file.file_path) continue;
        const buffer = await this.client.downloadFile(file.file_path);
        const mime = photo.mime ?? mimeFromPath(file.file_path);
        const result = await saveImageBuffer(buffer, mime, file.file_path);
        if (result) saved.push(result);
      } catch (error) {
        console.warn('[media] Не удалось скачать фото из Telegram:', errorMessage(error));
      }
    }
    return saved;
  }

  private async sendPhotos(
    chatId: number,
    photos: AttachmentRow[],
    caption?: string,
    keyboard?: Keyboard,
  ): Promise<void> {
    const chunks: AttachmentRow[][] = [];
    for (let index = 0; index < photos.length; index += 10) {
      chunks.push(photos.slice(index, index + 10));
    }

    let first = true;
    for (const chunk of chunks) {
      const fresh = chunk.map((photo) => getAttachment(photo.id) ?? photo);
      const cached = fresh.map((photo) => photo.telegram_file_id);
      const chunkCaption = first ? caption : undefined;

      if (fresh.length === 1) {
        const photo = fresh[0]!;
        const sent = await this.client.sendPhoto(
          chatId,
          photo,
          cached[0] ?? null,
          chunkCaption,
          first ? keyboard : undefined,
        );
        if (sent) store.setAttachmentTelegramFileId(photo.id, sent.file_id);
      } else {
        const sentMessages = await this.client.sendMediaGroup(
          chatId,
          fresh,
          cached,
          chunkCaption,
          first ? keyboard : undefined,
        );
        for (let index = 0; index < fresh.length; index += 1) {
          const sent = sentMessages[index];
          if (sent) store.setAttachmentTelegramFileId(fresh[index]!.id, sent.file_id);
        }
      }
      first = false;
    }
  }

  private async dispatch(
    update: TelegramUpdate,
    handler: (event: BotEvent) => Promise<void>,
  ): Promise<void> {
    if (update.callback_query) {
      const callback = update.callback_query;
      if (callback.from.is_bot) return;
      console.log(`[telegram] callback from ${callback.from.id}: ${callback.data ?? ''}`);
      await handler({
        type: 'callback',
        callback: {
          id: callback.id,
          user: toIncomingUser(callback.from),
          chatId: callback.message?.chat.id ?? callback.from.id,
          payload: callback.data ?? '',
        },
      });
      return;
    }

    const message = update.message ?? update.edited_message;
    const sender = message?.from;
    if (!message || !sender || sender.is_bot) return;
    const text = (message.text ?? message.caption ?? '').trim();
    const photos = telegramPhotos(message);
    if (text || photos.length > 0) {
      console.log(
        `[telegram] message from ${sender.id}: ${text ? `"${text.slice(0, 60)}"` : ''}${photos.length ? ` [photos=${photos.length}]` : ''}`.trim(),
      );
    }
    await handler({
      type: 'message',
      message: {
        user: toIncomingUser(sender),
        chatId: message.chat.id,
        text,
        photos,
      },
    });
  }
}

function mimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.heic': 'image/heic',
    '.heif': 'image/heif',
  };
  return map[ext] ?? 'image/jpeg';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
