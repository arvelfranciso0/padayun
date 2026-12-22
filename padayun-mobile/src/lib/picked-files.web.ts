import type { FileSource } from '@/data/materials';

import {
  localId,
  type PickedFile,
  type PickerAsset,
  SEND_MISSING,
  SEND_OFFLINE,
  SEND_REFUSED,
  SendError,
  type SignedUpload,
} from './picked-files-types';

export { type PickedFile, type PickerAsset, SendError } from './picked-files-types';

/** Nothing to delete on web: the browser's File is only ever held in memory. */
export function discardPickerCopy(_asset: PickerAsset): void {}

/**
 * The web version of src/lib/picked-files.ts. A browser tab has no file
 * system the app may write to, so picked files are held in memory: they never
 * leave the browser until the student taps Upload, and closing or reloading
 * the tab forgets them.
 */

type Entry = { userId: string; file: Omit<PickedFile, 'missing'>; blob: Blob };
const picked = new Map<string, Entry>();

export function listPicked(userId: string, topicId: string): PickedFile[] {
  return [...picked.values()]
    .filter((entry) => entry.userId === userId && entry.file.topicId === topicId)
    .map((entry) => ({ ...entry.file, missing: false }))
    .sort((x, y) => x.pickedAt - y.pickedAt);
}

export async function keepPicked(
  userId: string,
  topicId: string,
  sourceType: FileSource,
  asset: PickerAsset,
): Promise<PickedFile> {
  const blob = asset.file ?? (await (await fetch(asset.uri)).blob());
  const file = {
    id: localId(),
    topicId,
    sourceType,
    name: asset.name,
    mimeType: asset.mimeType,
    size: asset.size,
    pickedAt: Date.now(),
  };
  picked.set(file.id, { userId, file, blob });
  return { ...file, missing: false };
}

/** XMLHttpRequest rather than fetch: it is the browser API that reports upload progress. */
export function sendPicked(
  userId: string,
  file: PickedFile,
  upload: SignedUpload,
  onProgress?: (share: number) => void,
): Promise<void> {
  const entry = picked.get(file.id);
  if (!entry || entry.userId !== userId) return Promise.reject(new SendError(SEND_MISSING));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', upload.url);
    // The browser sets Content-Length from the body; storage checks it against the size it signed for.
    xhr.setRequestHeader('Content-Type', upload.headers['Content-Type'] ?? file.mimeType);
    if (onProgress) {
      xhr.upload.onprogress = (event) => onProgress(event.total > 0 ? event.loaded / event.total : 0);
    }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new SendError(SEND_REFUSED)));
    xhr.onerror = () => reject(new SendError(SEND_OFFLINE));
    xhr.send(entry.blob);
  });
}

export async function forgetPicked(_userId: string, file: Pick<PickedFile, 'topicId' | 'id'>): Promise<void> {
  picked.delete(file.id);
}

export function countPicked(userId: string): number {
  return [...picked.values()].filter((entry) => entry.userId === userId).length;
}

export async function forgetAllPicked(userId: string): Promise<void> {
  for (const [id, entry] of picked) {
    if (entry.userId === userId) picked.delete(id);
  }
}

export async function forgetTopicFiles(userId: string, topicId: string): Promise<void> {
  for (const [id, entry] of picked) {
    if (entry.userId === userId && entry.file.topicId === topicId) picked.delete(id);
  }
}

export async function forgetOtherUsers(userId: string | undefined): Promise<void> {
  for (const [id, entry] of picked) {
    if (entry.userId !== userId) picked.delete(id);
  }
}
