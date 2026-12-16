import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { getAttachment, setAttachmentToken } from './db.js';
import { absoluteMediaPath, downloadUrlPhotos } from './media.js';
import type { SavedPhoto } from './media.js';
import type { Keyboard } from './keyboards.js';
import type { AttachmentRow } from './types.js';
import type { BotEvent, BotTransport, IncomingPhoto, IncomingUser, SendOptions } from './transport.js';

export interface MaxUser {
  user_id: number;
  first_name: string;
  last_name?: string | null;
  username?: string | null;
  is_bot?: boolean;
}

export interface MaxAttachment {
  type: string;
  payload?: Record<string, unknown>;
}

export interface MaxMessage {
  body?: {
    mid?: string;
    seq?: number;
    text?: string | null;
    attachments?: MaxAttachment[] | null;
  } | null;
  sender?: MaxUser | null;
  recipient?: {
    chat_id?: number;
    chat_type?: 'dialog' | 'chat' | 'channel';
    user_id?: number;
  };
  timestamp: number;
}

export interface MaxCallback {
  timestamp: number;
  callback_id: string;
  payload?: string;
  user: MaxUser;
}

export interface MaxUpdate {
  update_type: string;
  timestamp: number;
  message?: MaxMessage;
  callback?: MaxCallback;
  chat_id?: number;
  user?: MaxUser;
  payload?: string | null;
  user_locale?: string | null;
}

export interface MaxButton {
  type: 'callback' | 'link' | 'message' | 'clipboard' | 'open_app';
  text: string;
  payload?: string;
  url?: string;
}

export interface InlineKeyboard {
  type: 'inline_keyboard';
  payload: { buttons: MaxButton[][] };
}

export type OutgoingAttachment =
  | { type: 'image'; payload: { token: string } }
  | InlineKeyboard;

export interface UpdatesResponse {
  updates: MaxUpdate[];
  marker: number | null;
}

export class MaxApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'unknown') {
    super(message);
    this.name = 'MaxApiError';
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function clampText(text: string): string {
  const limit = 4000;
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1)}…`;
}

function findToken(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.token === 'string' && record.token.length > 0) return record.token;
  for (const nested of Object.values(record)) {
    const token = findToken(nested);
    if (token) return token;
  }
  return null;
}

export class MaxClient {
  private readonly token: string;
  private readonly apiUrl: string;
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly lastSend = new Map<string, number>();

  constructor(token: string, apiUrl: string) {
    this.token = token;
    this.apiUrl = apiUrl;
  }

  get enabled(): boolean {
    return Boolean(this.token);
  }

  private async request<T>(
    pathname: string,
    init: RequestInit = {},
    timeoutMs = 30_000,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', this.token);
    if (init.body && !(init.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }

    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(`${this.apiUrl}${pathname}`, {
          ...init,
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });

        const raw = await response.text();
        let parsed: unknown = null;
        if (raw) {
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
        }

        if (response.ok) return parsed as T;

        const errorBody = parsed as { code?: string; message?: string } | null;
        const error = new MaxApiError(
          errorBody?.message || `MAX API вернул HTTP ${response.status}`,
          response.status,
          errorBody?.code || 'http_error',
        );

        if ((response.status === 429 || response.status >= 500) && attempt < 2) {
          const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
          await sleep(Number.isFinite(retryAfter) ? Math.min(retryAfter * 1000, 10_000) : 1000 * (attempt + 1));
          lastError = error;
          continue;
        }
        throw error;
      } catch (error) {
        lastError = error;
        const retryable =
          error instanceof MaxApiError ? error.status === 429 || error.status >= 500 : true;
        if (!retryable || attempt >= 2) throw error;
        await sleep(1000 * (attempt + 1));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Не удалось выполнить запрос к MAX API');
  }

  private enqueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const task = previous.then(async () => {
      const last = this.lastSend.get(key) ?? 0;
      const wait = Math.max(0, 550 - (Date.now() - last));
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

  async getMe(): Promise<MaxUser & { name?: string; username?: string }> {
    return this.request('/me');
  }

  async getUpdates(marker: number | null, timeoutSeconds = 30): Promise<UpdatesResponse> {
    const params = new URLSearchParams({
      timeout: String(timeoutSeconds),
      limit: '100',
    });
    if (marker != null) params.set('marker', String(marker));
    return this.request<UpdatesResponse>(
      `/updates?${params.toString()}`,
      { method: 'GET' },
      (timeoutSeconds + 20) * 1000,
    );
  }

  async sendMessage(
    userId: number,
    text: string,
    options: { keyboard?: InlineKeyboard; images?: string[] } = {},
  ): Promise<void> {
    const attachments: OutgoingAttachment[] = [];
    for (const token of (options.images ?? []).slice(0, options.keyboard ? 10 : 12)) {
      attachments.push({ type: 'image', payload: { token } });
    }
    if (options.keyboard) attachments.push(options.keyboard);

    await this.enqueue(`user:${userId}`, async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          await this.request(`/messages?user_id=${userId}`, {
            method: 'POST',
            body: JSON.stringify({
              text: clampText(text),
              attachments,
              notify: true,
            }),
          });
          return;
        } catch (error) {
          const retryable =
            error instanceof MaxApiError &&
            (error.code === 'attachment.not.ready' || error.status === 429);
          if (retryable && attempt < 3) {
            await sleep(1200 * (attempt + 1));
            continue;
          }
          throw error;
        }
      }
    });
  }

  async answerCallback(
    callbackId: string,
    options: { notification?: string; message?: { text: string; attachments?: OutgoingAttachment[] } } = {},
  ): Promise<void> {
    const body: Record<string, unknown> = {};
    if (options.notification) body.notification = options.notification;
    if (options.message) body.message = options.message;
    await this.enqueue(`callback:${callbackId}`, () =>
      this.request(`/answers?callback_id=${encodeURIComponent(callbackId)}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
  }

  async uploadImage(filePath: string, mime: string): Promise<string> {
    const upload = await this.request<{ url: string; token?: string }>('/uploads?type=image', {
      method: 'POST',
    });
    if (!upload?.url) throw new Error('MAX API не вернул ссылку для загрузки изображения');

    const buffer = await fs.readFile(filePath);
    const form = new FormData();
    form.append('data', new Blob([buffer], { type: mime }), path.basename(filePath));

    const response = await fetch(upload.url, {
      method: 'POST',
      headers: { Authorization: this.token },
      body: form,
      signal: AbortSignal.timeout(120_000),
    });

    if (!response.ok) {
      throw new MaxApiError(
        `Не удалось загрузить изображение в MAX (HTTP ${response.status})`,
        response.status,
        'upload_failed',
      );
    }

    const raw = await response.text();
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
    }

    const token = findToken(parsed) ?? upload.token ?? null;
    if (!token) throw new Error('MAX API не вернул токен загруженного изображения');
    return token;
  }
}

function toIncomingUser(user: MaxUser): IncomingUser {
  return {
    externalId: user.user_id,
    firstName: user.first_name,
    lastName: user.last_name ?? null,
    username: user.username ?? null,
  };
}

function toMaxKeyboard(keyboard: Keyboard): InlineKeyboard {
  return {
    type: 'inline_keyboard',
    payload: {
      buttons: keyboard.map((row) =>
        row.map((button) =>
          button.url
            ? { type: 'link', text: button.text, url: button.url }
            : { type: 'callback', text: button.text, payload: button.payload ?? 'noop' },
        ),
      ),
    },
  };
}

function isImageAttachment(attachment: MaxAttachment): boolean {
  if (attachment.type !== 'image') return false;
  const payload = attachment.payload ?? {};
  return typeof payload.url === 'string' && payload.url.length > 0;
}

function maxPhotos(attachments: MaxAttachment[] | null | undefined): IncomingPhoto[] {
  if (!attachments?.length) return [];
  return attachments
    .filter(isImageAttachment)
    .slice(0, 12)
    .map((attachment) => ({ kind: 'url', url: attachment.payload!.url as string }));
}

async function ensureMaxToken(attachment: AttachmentRow, max: MaxClient): Promise<string | null> {
  if (attachment.max_token) return attachment.max_token;
  try {
    const filePath = absoluteMediaPath(attachment);
    await fs.access(filePath);
    const token = await max.uploadImage(filePath, attachment.mime);
    setAttachmentToken(attachment.id, token);
    return token;
  } catch (error) {
    console.warn(`[media] Не удалось подготовить фото #${attachment.id} для MAX:`, (error as Error).message);
    return null;
  }
}

async function attachmentTokens(
  attachments: AttachmentRow[],
  max: MaxClient,
  limit = 10,
): Promise<string[]> {
  const tokens: string[] = [];
  for (const attachment of attachments.slice(0, limit)) {
    const fresh = getAttachment(attachment.id) ?? attachment;
    const token = await ensureMaxToken(fresh, max);
    if (token) tokens.push(token);
  }
  return tokens;
}

export class MaxTransport implements BotTransport {
  readonly platform = 'max' as const;
  readonly title = 'MAX';
  private running = false;

  constructor(private readonly client: MaxClient) {}

  get enabled(): boolean {
    return this.client.enabled;
  }

  async getMe(): Promise<string | null> {
    const me = await this.client.getMe();
    return me.name ?? me.first_name ?? null;
  }

  async startPolling(handler: (event: BotEvent) => Promise<void>): Promise<void> {
    if (!this.enabled) {
      console.warn('[bot] MAX_BOT_TOKEN не задан — бот MAX отключён.');
      return;
    }

    this.running = true;
    const storedMarker = store.getMeta('max_marker');
    let marker = storedMarker && Number.isFinite(Number(storedMarker)) ? Number(storedMarker) : null;
    let backoff = 1000;

    const me = await this.client.getMe().catch((error) => {
      console.error('[bot] Не удалось проверить токен MAX:', errorMessage(error));
      return null;
    });
    if (me) {
      console.log(`[bot] MAX: подключён как ${me.name ?? me.first_name} (id ${me.user_id}).`);
    }

    while (this.running) {
      try {
        const response = await this.client.getUpdates(marker, 30);
        if (response.marker != null) {
          marker = response.marker;
          store.setMeta('max_marker', String(marker));
        }
        for (const update of response.updates) {
          await this.dispatch(update, handler);
        }
        backoff = 1000;
      } catch (error) {
        if (!this.running) break;
        const message = errorMessage(error);
        if (error instanceof MaxApiError && error.status === 401) {
          console.error('[bot] MAX отклонил токен (401). Проверьте MAX_BOT_TOKEN.');
        } else {
          console.error(`[bot] MAX: ошибка получения обновлений: ${message}`);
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
    const limit = options.keyboard ? 10 : 12;
    const tokens = photos.length > 0 ? await attachmentTokens(photos, this.client, limit) : [];
    await this.client.sendMessage(externalId, text, {
      keyboard: options.keyboard ? toMaxKeyboard(options.keyboard) : undefined,
      images: tokens,
    });
  }

  async answerCallback(callbackId: string, notification?: string): Promise<void> {
    await this.client.answerCallback(callbackId, notification ? { notification } : {});
  }

  async downloadPhotos(photos: IncomingPhoto[]): Promise<SavedPhoto[]> {
    const urls = photos
      .filter((photo) => photo.kind === 'url' && photo.url)
      .map((photo) => photo.url as string);
    return downloadUrlPhotos(urls);
  }

  private async dispatch(
    update: MaxUpdate,
    handler: (event: BotEvent) => Promise<void>,
  ): Promise<void> {
    switch (update.update_type) {
      case 'message_created': {
        const message = update.message;
        const sender = message?.sender;
        if (!message || !sender || sender.is_bot) return;
        const user = toIncomingUser(sender);
        await handler({
          type: 'message',
          message: {
            user,
            chatId: message.recipient?.chat_id ?? sender.user_id,
            text: (message.body?.text ?? '').trim(),
            photos: maxPhotos(message.body?.attachments),
          },
        });
        return;
      }
      case 'message_callback': {
        const callback = update.callback;
        if (!callback) return;
        await handler({
          type: 'callback',
          callback: {
            id: callback.callback_id,
            user: toIncomingUser(callback.user),
            chatId: update.message?.recipient?.chat_id ?? callback.user.user_id,
            payload: callback.payload ?? '',
          },
        });
        return;
      }
      case 'bot_started': {
        if (!update.user) return;
        await handler({
          type: 'started',
          user: toIncomingUser(update.user),
          chatId: update.chat_id ?? update.user.user_id,
          payload: update.payload ?? null,
        });
        return;
      }
      default:
        return;
    }
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
