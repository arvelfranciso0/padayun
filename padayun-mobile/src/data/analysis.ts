import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { authClient } from '@/lib/auth';

import { type ApiMaterial, materialKeys } from './materials';
import { refreshPlans } from './plan-keys';
import { refreshSubscription } from './subscription';
import { topicKeys } from './topics';

/**
 * Analysis (CLAUDE.md §5): the third consent, after picking and uploading.
 * Asking sends the named files to Claude, on the server; nothing on this
 * device talks to Claude, and nothing is analysed that wasn't asked for.
 */

/** A section as GET /api/topics/:id/analysis sends it. Its title came from the student's file: show it as text only. */
export type ApiSection = {
  id: string;
  materialId: string;
  fileName: string | null;
  title: string;
  sortOrder: number;
  estimatedMinutes: number;
  pageStart: number | null;
  pageEnd: number | null;
  examWeight: number | null;
  dropped: boolean;
  conceptCount: number;
};

export type AnalysisSummary = { analysed: number; pages: number; inProgress: number; failed: number };
export type AnalysisResult = { summary: AnalysisSummary; sections: ApiSection[] };

/** The review multiplier: every section is learned once and reviewed, so its estimate counts 1.25 times (§2). */
export const REVIEW_MULTIPLIER = 1.25;

/** Minutes a night, as the stepper allows them: 5-minute steps from 10 to 120. */
export const MINUTES_MIN = 10;
export const MINUTES_MAX = 120;

/** Total work for the sections kept, review included, in minutes. */
export function neededMinutes(sections: readonly ApiSection[]): number {
  return Math.round(sections.filter((s) => !s.dropped).reduce((sum, s) => sum + s.estimatedMinutes, 0) * REVIEW_MULTIPLIER);
}

/** Minutes a night that fit the work into the nights left: rounded up to the next 5, inside the stepper's range. */
export function suggestedMinutes(needed: number, nights: number): number | undefined {
  if (nights <= 0) return undefined;
  const raw = Math.ceil(needed / nights / 5) * 5;
  return Math.min(MINUTES_MAX, Math.max(MINUTES_MIN, raw));
}

/** "3h 20m", "45m". */
export function hoursMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

const keys = {
  result: (userId: string | undefined, topicId: string) => ['analysis', userId ?? 'signed-out', topicId] as const,
};

const useUserId = () => authClient.useSession().data?.user.id;

/** How often to look again while files are being analysed. Only these two screens poll (§8c). */
export const ANALYSIS_POLL_MS = 4000;

/** What analysis found on a topic. Polls only while a file is still being read. */
export function useAnalysis(topicId: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: keys.result(userId, topicId ?? ''),
    queryFn: () => api<AnalysisResult>(`/api/topics/${encodeURIComponent(topicId!)}/analysis`),
    enabled: !!userId && !!topicId,
    refetchInterval: (query) => ((query.state.data?.summary.inProgress ?? 0) > 0 ? ANALYSIS_POLL_MS : false),
  });
}

/** "Analyse N files": the student's consent to send exactly these files for analysis. */
export function useRequestAnalysis(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: materialKeys.list(userId, topicId) }),
      queryClient.invalidateQueries({ queryKey: keys.result(userId, topicId) }),
      queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) }),
      refreshSubscription(queryClient, userId),
    ]);
  return useMutation({
    mutationFn: async (materialIds: string[]) =>
      (
        await api<{ materials: ApiMaterial[] }>(`/api/topics/${encodeURIComponent(topicId)}/analysis`, {
          method: 'POST',
          body: { materialIds },
        })
      ).materials,
    // A refusal (the day's allowance, too many at once) can still have changed nothing: refresh either way.
    onSettled: refresh,
  });
}

/**
 * Drops a section from the plan, or puts it back. Shown at once; if the
 * server refuses, the list goes back to what the server has.
 */
export function useSetDropped(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  const key = keys.result(userId, topicId);
  return useMutation({
    mutationFn: ({ id, dropped }: { id: string; dropped: boolean }) =>
      api<{ section: ApiSection }>(`/api/sections/${encodeURIComponent(id)}`, { method: 'PATCH', body: { dropped } }),
    onMutate: async ({ id, dropped }) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<AnalysisResult>(key, (old) =>
        old ? { ...old, sections: old.sections.map((s) => (s.id === id ? { ...s, dropped } : s)) } : old,
      );
    },
    // A section kept or removed leaves the plan out of date.
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: key }), refreshPlans(queryClient, userId)]),
  });
}
