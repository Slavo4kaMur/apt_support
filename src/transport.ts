import type { Keyboard } from './keyboards.js';
import type { SavedPhoto } from './media.js';
import type { AttachmentRow, Platform } from './types.js';

export interface IncomingUser {
  externalId: number;
  firstName: string;
  lastName?: string | null;
  username?: string | null;
}

export interface IncomingPhoto {
  kind: 'url' | 'telegram';
  url?: string;
  fileId?: string;
  fileUniqueId?: string;
  mime?: string;
}

export interface IncomingMessage {
  user: IncomingUser;
  chatId: number;
  text: string;
  photos: IncomingPhoto[];
}

export interface IncomingCallback {
  id: string;
  user: IncomingUser;
  chatId: number;
  payload: string;
}

export type BotEvent =
  | { type: 'message'; message: IncomingMessage }
  | { type: 'callback'; callback: IncomingCallback }
  | { type: 'started'; user: IncomingUser; chatId: number; payload?: string | null };

export interface SendOptions {
  keyboard?: Keyboard;
  photos?: AttachmentRow[];
}

export interface BotTransport {
  readonly platform: Platform;
  readonly enabled: boolean;
  /** Человекочитаемое имя платформы: MAX, Telegram. */
  readonly title: string;
  getMe(): Promise<string | null>;
  startPolling(handler: (event: BotEvent) => Promise<void>): Promise<void>;
  stop(): void;
  sendMessage(externalId: number, text: string, options?: SendOptions): Promise<void>;
  answerCallback(callbackId: string, notification?: string): Promise<void>;
  downloadPhotos(photos: IncomingPhoto[]): Promise<SavedPhoto[]>;
}

export function displayUserName(user: {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  externalId: number;
}): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  if (full) return full;
  if (user.username) return `@${user.username.replace(/^@/, '')}`;
  return `Пользователь ${user.externalId}`;
}
