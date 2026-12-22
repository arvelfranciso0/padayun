import { Directory, File, Paths, UploadType } from 'expo-file-system';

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

/**
 * Files the student has picked but not uploaded: the "on this device" half
 * of the privacy promise (CLAUDE.md §8d). Picking is not uploading. A picked
 * file is copied here and stays here until the student taps Upload, and is
 * deleted from here once the upload is confirmed or the student removes it.
 *
 * They live in the cache directory, which iOS never backs up to iCloud, so
 * handouts don't land there silently (expo-file-system has no per-file
 * backup flag). The price: the system may clear the cache when storage runs
 * low, and a cleared file shows as missing, to be picked again.
 *
 * Layout: cache/materials/<userId>/<topicId>/<localId>/{data, meta.json}.
 * Grouped by user, so the next account on this device sees none of these,
 * and the root layout deletes other users' folders on sign-in.
 */

const root = () => new Directory(Paths.cache, 'materials');
const topicDir = (userId: string, topicId: string) => new Directory(root(), userId, topicId);
const entryDir = (userId: string, file: Pick<PickedFile, 'topicId' | 'id'>) =>
  new Directory(topicDir(userId, file.topicId), file.id);

type Meta = Omit<PickedFile, 'missing'>;

/** The files picked for a topic, oldest first. */
export function listPicked(userId: string, topicId: string): PickedFile[] {
  const dir = topicDir(userId, topicId);
  if (!dir.exists) return [];
  const files: PickedFile[] = [];
  for (const entry of dir.list()) {
    if (!(entry instanceof Directory)) continue;
    const meta = new File(entry, 'meta.json');
    if (!meta.exists) continue;
    try {
      const saved = JSON.parse(meta.textSync()) as Meta;
      files.push({ ...saved, missing: !new File(entry, 'data').exists });
    } catch {
      // A half-written entry from a crash: not a file the student can act on.
      entry.delete();
    }
  }
  return files.sort((x, y) => x.pickedAt - y.pickedAt);
}

/**
 * Keeps a picked file for a topic. The picker's own copy, when it made one in
 * the cache, is deleted, so exactly one copy of the handout exists in the app.
 */
export async function keepPicked(
  userId: string,
  topicId: string,
  sourceType: FileSource,
  asset: PickerAsset,
): Promise<PickedFile> {
  const meta: Meta = {
    id: localId(),
    topicId,
    sourceType,
    name: asset.name,
    mimeType: asset.mimeType,
    size: asset.size,
    pickedAt: Date.now(),
  };
  const dir = entryDir(userId, meta);
  dir.create({ intermediates: true, idempotent: true });
  const source = new File(asset.uri);
  const data = new File(dir, 'data');
  if (inCache(asset.uri)) {
    await source.move(data);
  } else {
    await source.copy(data);
  }
  await new File(dir, 'meta.json').write(JSON.stringify(meta));
  return { ...meta, missing: false };
}

/**
 * Whether a picker's copy sits in this app's cache. Compared without the
 * scheme and iOS's /private prefix, which the same folder can be named with
 * or without.
 */
function inCache(uri: string): boolean {
  const plain = (u: string) => decodeURI(u).replace(/^file:\/\//, '').replace(/^\/private(?=\/)/, '');
  return plain(uri).startsWith(plain(Paths.cache.uri));
}

/**
 * Deletes the copy a picker made of a file that wasn't kept (refused, or
 * left over when keeping failed), so nothing of it stays on the device.
 * Only ever touches the app's own cache, never the student's original.
 */
export function discardPickerCopy(asset: PickerAsset): void {
  if (!inCache(asset.uri)) return;
  try {
    const copy = new File(asset.uri);
    if (copy.exists) copy.delete();
  } catch {
    // Already gone, or the system is clearing the cache itself.
  }
}

/** Sends the bytes to storage with the signed request, reporting the share sent so far (0–1). */
export async function sendPicked(
  userId: string,
  file: PickedFile,
  upload: SignedUpload,
  onProgress?: (share: number) => void,
): Promise<void> {
  const data = new File(entryDir(userId, file), 'data');
  if (!data.exists) throw new SendError(SEND_MISSING);
  let status: number;
  try {
    ({ status } = await data.upload(upload.url, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      // Content-Length comes from the file itself, and storage checks it against the size it signed for.
      headers: { 'Content-Type': upload.headers['Content-Type'] ?? file.mimeType },
      ...(onProgress && {
        onProgress: ({ bytesSent, totalBytes }) => onProgress(totalBytes > 0 ? bytesSent / totalBytes : 0),
      }),
    }));
  } catch {
    throw new SendError(SEND_OFFLINE);
  }
  if (status < 200 || status >= 300) throw new SendError(SEND_REFUSED);
}

/** Deletes one picked file from this device: after its upload is confirmed, or when the student removes it. */
export async function forgetPicked(userId: string, file: Pick<PickedFile, 'topicId' | 'id'>): Promise<void> {
  const dir = entryDir(userId, file);
  if (dir.exists) dir.delete();
}

/** How many files this user has picked and not uploaded, across all topics: for the Account screen. */
export function countPicked(userId: string): number {
  const dir = new Directory(root(), userId);
  if (!dir.exists) return 0;
  return dir
    .list()
    .filter((entry): entry is Directory => entry instanceof Directory)
    .reduce((sum, topic) => sum + listPicked(userId, topic.name).length, 0);
}

/** Deletes every file this user picked on this device: "Delete all my materials". */
export async function forgetAllPicked(userId: string): Promise<void> {
  const dir = new Directory(root(), userId);
  if (dir.exists) dir.delete();
}

/** Deletes every file picked for a topic: when the topic is deleted. */
export async function forgetTopicFiles(userId: string, topicId: string): Promise<void> {
  const dir = topicDir(userId, topicId);
  if (dir.exists) dir.delete();
}

/**
 * Deletes picked files that belong to anyone but `userId`, or to everyone
 * when it is undefined (the account was deleted, or nobody is signed in).
 */
export async function forgetOtherUsers(userId: string | undefined): Promise<void> {
  const dir = root();
  if (!dir.exists) return;
  for (const entry of dir.list()) {
    if (entry instanceof Directory && entry.name !== userId) entry.delete();
  }
}
