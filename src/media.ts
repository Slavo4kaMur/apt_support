import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import type { AttachmentRow } from './types.js';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

export interface SavedPhoto {
  filePath: string;
  mime: string;
  size: number;
}

function extensionFor(mime: string, hint = ''): string {
  const byMime = EXTENSIONS[mime.toLowerCase()];
  if (byMime) return byMime;
  try {
    const ext = path.extname(new URL(hint).pathname).toLowerCase();
    if (/^\.[a-z0-9]{2,5}$/.test(ext)) return ext;
  } catch {
    // hint may be a plain file name or empty
  }
  const plain = path.extname(hint).toLowerCase();
  if (/^\.[a-z0-9]{2,5}$/.test(plain)) return plain;
  return '.jpg';
}

export function absoluteMediaPath(attachment: AttachmentRow): string {
  return path.isAbsolute(attachment.file_path)
    ? attachment.file_path
    : path.resolve(config.root, attachment.file_path);
}

export async function saveImageBuffer(
  buffer: Buffer,
  mime: string,
  hint = '',
): Promise<SavedPhoto | null> {
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return null;
  const normalized = mime.toLowerCase().startsWith('image/') ? mime.toLowerCase() : 'image/jpeg';
  const ext = extensionFor(normalized, hint);
  const fileName = `${Date.now()}-${randomUUID()}${ext}`;
  const filePath = path.join(config.uploadDir, fileName);
  await fs.writeFile(filePath, buffer);
  return { filePath, mime: normalized, size: buffer.byteLength };
}

export async function downloadUrlPhoto(url: string): Promise<SavedPhoto | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
    if (!response.ok) return null;

    const length = Number.parseInt(response.headers.get('content-length') ?? '', 10);
    if (Number.isFinite(length) && length > MAX_IMAGE_BYTES) return null;

    const buffer = Buffer.from(await response.arrayBuffer());
    const contentType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
    return saveImageBuffer(buffer, contentType || 'image/jpeg', url);
  } catch (error) {
    console.warn('[media] Не удалось скачать фото:', (error as Error).message);
    return null;
  }
}

export async function downloadUrlPhotos(urls: string[], limit = 12): Promise<SavedPhoto[]> {
  const saved: SavedPhoto[] = [];
  for (const url of urls.slice(0, limit)) {
    const photo = await downloadUrlPhoto(url);
    if (photo) saved.push(photo);
  }
  return saved;
}
