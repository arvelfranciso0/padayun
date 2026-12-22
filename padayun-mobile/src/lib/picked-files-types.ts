import type { FileSource } from '@/data/materials';

/** A file the student picked for a topic: still only on this device. */
export type PickedFile = {
  /** Local id, never sent anywhere. */
  id: string;
  topicId: string;
  sourceType: FileSource;
  name: string;
  mimeType: string;
  size: number;
  pickedAt: number;
  /**
   * The operating system cleared it (iOS and Android may empty the cache when
   * storage runs low): it can't be uploaded, only picked again.
   */
  missing: boolean;
};

/** What a picker hands over. On web, `file` is the browser's File. */
export type PickerAsset = { uri: string; name: string; mimeType: string; size: number; file?: Blob };

/** The signed request the API returned for one upload. */
export type SignedUpload = { url: string; headers: Record<string, string> };

/** A send that storage refused or that never got there, with a message the student can act on. */
export class SendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SendError';
  }
}

export const SEND_OFFLINE = 'The upload stopped: we can’t reach Padayon. Check your connection and tap Upload again.';
export const SEND_REFUSED = 'The upload didn’t go through. Tap Upload to try again.';
export const SEND_MISSING = 'This file is no longer on this device. Pick it again to upload it.';

/** A short random id for a picked file. Local only, so it needn't be unguessable. */
export function localId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
