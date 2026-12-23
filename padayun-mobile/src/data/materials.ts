import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { api, ApiError } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { pickFor } from '@/lib/pick';
import {
  countPicked,
  discardPickerCopy,
  forgetAllPicked,
  forgetPicked,
  keepPicked,
  listPicked,
  type PickedFile,
  sendPicked,
} from '@/lib/picked-files';

import { refreshPlans } from './plan-keys';
import { topicKeys } from './topics';
import { refreshSubscription } from './subscription';

/**
 * Materials: the files a student uploads to a topic (CLAUDE.md §8d).
 *
 * Three separate steps, never collapsed: picking keeps a file on this device
 * (src/lib/picked-files), uploading sends it to Padayon when the student taps
 * Upload, and analysis is a third consent (src/data/analysis.ts).
 */

/** The sources that arrive as a file. Link and Paste text come later. */
export type FileSource = 'pdf' | 'slides' | 'scan_notes' | 'photo';

/** The server's rules (padayun-backend src/services/material-rules.ts), mirrored so a refusal is never a surprise. */
const PDF = 'application/pdf';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
export const ACCEPTED_TYPES: Record<FileSource, readonly string[]> = {
  pdf: [PDF],
  slides: [PPTX, PDF],
  scan_notes: [...IMAGES, PDF],
  photo: IMAGES,
};
const MB = 1024 * 1024;
/** Photos are capped lower, by what the file is, not where it came from: Claude reads images up to about 7.5 MB. */
export const MAX_DOCUMENT_BYTES = 32 * MB;
export const MAX_IMAGE_BYTES = 7 * MB;
export const maxBytes = (mimeType: string) => (IMAGES.includes(mimeType) ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES);

/** A material as the API sends it. */
export type ApiMaterial = {
  id: string;
  topicId: string;
  sourceType: FileSource | 'link' | 'paste_text';
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  pageCount: number | null;
  analysisRequestedAt: string | null;
  status: 'queued' | 'reading' | 'mapping' | 'ready' | 'failed' | null;
  failMessage: string | null;
  /** Which failure it was. `free_pages`: past Free's 20 pages, so the row offers Plus. */
  failCode: string | null;
  createdAt: string;
};

/** What the API answers when an upload starts: where to send the bytes, and exactly how. */
type StartedUpload = {
  material: ApiMaterial;
  upload: { url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string };
};

/** "1.2 MB", "840 KB". */
export function fileSize(bytes: number): string {
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Why this file can't be uploaded, in the server's words, or undefined if it
 * can. Checked as soon as a file is picked, so the student hears it then.
 */
export function uploadProblem(source: FileSource, mimeType: string, size: number): string | undefined {
  if (!ACCEPTED_TYPES[source].includes(mimeType)) {
    return source === 'slides'
      ? 'That doesn’t look like a slides file we can read. Save it as .pptx or export it as a PDF, then pick that.'
      : source === 'photo'
        ? 'That photo’s format can’t be read. Save it as a JPEG or PNG and pick that.'
        : 'That file isn’t a PDF. Export it as a PDF and pick that instead.';
  }
  if (size <= 0) return 'That file is empty. Pick it again.';
  if (size > maxBytes(mimeType)) {
    return IMAGES.includes(mimeType)
      ? `That photo is over ${MAX_IMAGE_BYTES / MB} MB. Take it again at a lower resolution, or crop it to the notes.`
      : `That file is over ${MAX_DOCUMENT_BYTES / MB} MB. Split it into parts, or export only the chapters you need.`;
  }
  return undefined;
}

const keys = {
  list: (userId: string | undefined, topicId: string) => ['materials', userId ?? 'signed-out', topicId] as const,
};

/** For other data modules that change a topic's files (asking for analysis). */
export const materialKeys = keys;

/** How often the file list looks again while a file is being analysed: the one screen that polls (§8c). */
const STATUS_POLL_MS = 4000;
/** Whether analysis is still working on this file: waiting for it, reading it, or mapping it. */
export const isAnalysing = (m: Pick<ApiMaterial, 'status'>) =>
  m.status === 'queued' || m.status === 'reading' || m.status === 'mapping';

const useUserId = () => authClient.useSession().data?.user.id;

/**
 * A topic's uploaded files, oldest first. Refreshed after the app's own
 * changes and on focus; on a timer only while analysis is reading one of
 * them (queued → reading → mapping → ready), so the student sees it move.
 */
export function useMaterials(topicId: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: keys.list(userId, topicId ?? ''),
    queryFn: async () =>
      (await api<{ materials: ApiMaterial[] }>(`/api/topics/${encodeURIComponent(topicId!)}/materials`)).materials,
    enabled: !!userId && !!topicId,
    refetchInterval: (query) => (query.state.data?.some(isAnalysing) ? STATUS_POLL_MS : false),
  });
}

/**
 * Uploads in flight, by picked file, with the share sent so far. Kept outside
 * any screen, so leaving the screen and coming back still shows the upload,
 * and nothing can start it twice or delete the file under it.
 */
const inFlight = new Map<string, number>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The share of this file sent so far (0–1) while it uploads, or undefined. */
export function useUploadProgress(file: PickedFile): number | undefined {
  return useSyncExternalStore(subscribe, () => inFlight.get(file.id));
}

/** Whether any upload is still on its way. */
export function useUploading(): boolean {
  return useSyncExternalStore(subscribe, () => inFlight.size > 0);
}

/**
 * Sends one picked file to Padayon, when the student taps Upload: asks for a
 * signed URL, sends the bytes straight to storage, then has the server check
 * them. Only then is the copy on this device deleted, so a failure at any
 * step leaves the file where it was, ready to try again.
 */
export function useUploadPicked(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: PickedFile) => {
      if (inFlight.has(file.id)) throw new Error('This file is already uploading.');
      inFlight.set(file.id, 0);
      changed();
      try {
        const { material, upload } = await api<StartedUpload>(`/api/topics/${encodeURIComponent(topicId)}/materials`, {
          method: 'POST',
          body: { sourceType: file.sourceType, fileName: file.name, contentType: file.mimeType, sizeBytes: file.size },
        });
        try {
          await sendPicked(userId!, file, upload, (share) => {
            inFlight.set(file.id, share);
            changed();
          });
          const confirmed = await api<{ material: ApiMaterial }>(`/api/materials/${material.id}/uploaded`, {
            method: 'POST',
          });
          return confirmed.material;
        } catch (err) {
          // The row says this file is still only on this phone, so Padayon
          // mustn't keep a copy of it: drop the upload now, whether the bytes
          // never went or the check never answered, rather than leave it to
          // the nightly sweep. Best effort; a refusal has dropped it already.
          void api(`/api/materials/${material.id}`, { method: 'DELETE' }).catch(() => undefined);
          throw err;
        }
      } finally {
        inFlight.delete(file.id);
        changed();
      }
    },
    onSuccess: async (_material, file) => {
      if (userId) await forgetPicked(userId, file);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.list(userId, topicId) }),
        queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) }),
        queryClient.invalidateQueries({ queryKey: pickedKeys.all(userId) }),
      ]);
    },
  });
}

/** Removes an uploaded file from the topic, and from Padayon's storage. */
export function useRemoveMaterial(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/materials/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: async () => {
      // A removed file takes its sections, and their nights, out of the plan.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.list(userId, topicId) }),
        queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) }),
        refreshPlans(queryClient, userId),
        // Its pages go back to the free allowance.
        refreshSubscription(queryClient, userId),
      ]);
    },
    onError: async (err) => {
      // Already gone (another device removed it): refresh rather than keep a stale row.
      if (err instanceof ApiError && err.status === 404) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.list(userId, topicId) }),
          queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) }),
        ]);
      }
    },
  });
}

/** Query keys for the picked files on this device, kept here so uploads can refresh them. */
export const pickedKeys = {
  all: (userId: string | undefined) => ['picked', userId ?? 'signed-out'] as const,
  list: (userId: string | undefined, topicId: string) => ['picked', userId ?? 'signed-out', topicId] as const,
  count: (userId: string | undefined) => ['picked', userId ?? 'signed-out', 'count'] as const,
};

/** How many files are only on this device, across every topic. */
export function usePickedCount() {
  const userId = useUserId();
  return useQuery({
    queryKey: pickedKeys.count(userId),
    queryFn: () => countPicked(userId!),
    enabled: !!userId,
    gcTime: 0,
    retry: false,
  });
}

/**
 * "Delete all my materials": every uploaded file, from Padayon's storage,
 * and every file picked on this device. Topics stay.
 */
export function useRemoveAllMaterials() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api<{ removed: number }>('/api/materials', { method: 'DELETE' });
      await forgetAllPicked(userId!);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['materials', userId ?? 'signed-out'] }),
        queryClient.invalidateQueries({ queryKey: pickedKeys.all(userId) }),
        queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) }),
        refreshPlans(queryClient, userId),
        refreshSubscription(queryClient, userId),
      ]),
  });
}

/**
 * The files picked for a topic that are still only on this device. Read
 * from the device, not the network; in the query cache only so the screen
 * refreshes when they change. Never persisted (§8d).
 */
export function usePicked(topicId: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: pickedKeys.list(userId, topicId ?? ''),
    queryFn: () => listPicked(userId!, topicId!),
    enabled: !!userId && !!topicId,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
}

/** A file the picker handed over that can't be uploaded, and why. */
export type Refused = { name: string; problem: string };

/**
 * Opens the picker for a source and keeps what the student chose on this
 * device. Files the server would refuse are reported instead of kept, so the
 * student hears it now rather than after an upload.
 */
export function usePickFiles(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (source: FileSource): Promise<{ kept: PickedFile[]; refused: Refused[] }> => {
      const assets = await pickFor(source);
      const kept: PickedFile[] = [];
      const refused: Refused[] = [];
      let done = 0;
      try {
        for (const asset of assets) {
          const problem = uploadProblem(source, asset.mimeType, asset.size);
          if (problem) {
            refused.push({ name: asset.name, problem });
            discardPickerCopy(asset);
          } else {
            kept.push(await keepPicked(userId!, topicId, source, asset));
          }
          done += 1;
        }
      } finally {
        // Keeping one failed: the picker's copies of the rest go too.
        for (const asset of assets.slice(done)) discardPickerCopy(asset);
      }
      return { kept, refused };
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: pickedKeys.all(userId) }),
  });
}

/** Deletes a picked file from this device without uploading it. */
export function useForgetPicked(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: PickedFile) => forgetPicked(userId!, file),
    onSettled: () => queryClient.invalidateQueries({ queryKey: pickedKeys.all(userId) }),
  });
}
