import { type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { type CalendarDate, today } from '@/lib/calendar-date';

import { refreshPlans } from './plan-keys';
import { topicKeys } from './topics';

/**
 * Feedback → adaptation → Won't fit (CLAUDE.md §2, milestone 9). What the
 * plan does in answer to a rating is worked out on the server and only
 * shown here (§8c): the app never guesses what moved. Ratings themselves
 * go through the outbox in tonight.ts, so one given offline isn't lost.
 */

export type Level = 'lost_me' | 'shaky' | 'getting_it' | 'solid';

/** The four levels, each with what it does to the plan (§2's table). */
export const CONFIDENCE: readonly { level: Level; label: string; effect: string; bars: number }[] = [
  { level: 'lost_me', label: 'Lost me', effect: 'relearn tomorrow', bars: 1 },
  { level: 'shaky', label: 'Shaky', effect: 'extra practice', bars: 2 },
  { level: 'getting_it', label: 'Getting it', effect: 'review in 3 days', bars: 3 },
  { level: 'solid', label: 'Solid', effect: 'review in 6 days', bars: 4 },
];

export const LEVEL_LABEL = Object.fromEntries(CONFIDENCE.map((c) => [c.level, c.label])) as Record<Level, string>;

/** The hard-tags the server accepts, word for word. */
export const HARD_TAGS = ['Too much at once', 'Wording in the handout', 'No example', 'Ran out of time'] as const;

/**
 * One change to the plan, worded by the server. `what` can quote section
 * and concept names from the student's files: text only (§6).
 */
export type ApiChange = { tag: 'moved' | 'pushed' | 'added'; what: string; why: string };

export type ApiAdaptation = {
  id: string;
  topicId: string;
  deadline: CalendarDate;
  cause: 'feedback' | 'raise' | 'cut';
  headline: string;
  changes: ApiChange[];
  /** False when the nights left can't hold the work: Won't fit. */
  fits: boolean;
  shortBy: number;
  minutesBefore: number;
  minutesAfter: number;
  createdAt: string;
};

/** The two ways out of a plan that no longer fits. Neither moves the deadline. */
export type ApiOptions = {
  fits: boolean;
  nightsLeft: number;
  minutesPerNight: number;
  needed: number;
  capacity: number;
  shortBy: number;
  raise: { minutesPerNight: number; heaviest: { on: CalendarDate; minutes: number } | null } | null;
  cut: {
    sections: { id: string; title: string; minutes: number; examWeight: number | null }[];
    minutesRecovered: number;
    examWeight: number;
    weightUnknown: boolean;
  } | null;
};

export type ApiWeakArea = {
  concept: { id: string; name: string };
  section: { id: string; title: string };
  confidence: Level;
  ratedOn: CalendarDate;
};

const useUserId = () => authClient.useSession().data?.user.id;

const adaptKeys = {
  one: (userId: string | undefined, id: string) => ['adaptation', userId ?? 'signed-out', id] as const,
  options: (userId: string | undefined, topicId: string, day: string) => ['plan-options', userId ?? 'signed-out', topicId, day] as const,
  weakAll: (userId: string | undefined) => ['weak-areas', userId ?? 'signed-out'] as const,
  weak: (userId: string | undefined, topicId: string) => ['weak-areas', userId ?? 'signed-out', topicId] as const,
};

/** After the plan adapts: every read that shows it asks again. */
export function refreshAfterAdapting(queryClient: QueryClient, userId: string | undefined) {
  return Promise.all([
    refreshPlans(queryClient, userId),
    queryClient.invalidateQueries({ queryKey: adaptKeys.weakAll(userId) }),
    queryClient.invalidateQueries({ queryKey: ['plan-options', userId ?? 'signed-out'] }),
  ]);
}

/** A change to a plan the server already made, by its id. */
export function useAdaptation(id: string | undefined) {
  const userId = useUserId();
  return useQuery(
    queryOptions({
      queryKey: adaptKeys.one(userId, id ?? ''),
      queryFn: async () => (await api<{ adaptation: ApiAdaptation }>(`/api/adaptations/${encodeURIComponent(id!)}`)).adaptation,
      enabled: !!userId && !!id,
      staleTime: Infinity, // an adaptation never changes once made
    }),
  );
}

/** What the nights left hold, and the two ways to make the work fit. */
export function usePlanOptions(topicId: string | undefined) {
  const userId = useUserId();
  const day = today();
  return useQuery({
    queryKey: adaptKeys.options(userId, topicId ?? '', day),
    queryFn: async () =>
      (await api<{ options: ApiOptions }>(`/api/topics/${encodeURIComponent(topicId!)}/plan/options?today=${encodeURIComponent(day)}`))
        .options,
    enabled: !!userId && !!topicId,
  });
}

/** Takes one of the Won't-fit options. The server re-plans; the answer is the adaptation it made. */
export function useResolvePlan(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (choice: { option: 'raise' } | { option: 'cut'; sectionIds: string[] }) =>
      (
        await api<{ adaptation: ApiAdaptation }>(`/api/topics/${encodeURIComponent(topicId)}/plan/resolve`, {
          method: 'POST',
          body: { ...choice, today: today() },
        })
      ).adaptation,
    onSuccess: async (adaptation) => {
      queryClient.setQueryData(adaptKeys.one(userId, adaptation.id), adaptation);
      // More minutes a night changes the topic too.
      await Promise.all([refreshAfterAdapting(queryClient, userId), queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) })]);
    },
  });
}

/** The topic's concepts last rated Shaky or Lost me, the worst first. */
export function useWeakAreas(topicId: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: adaptKeys.weak(userId, topicId ?? ''),
    queryFn: async () =>
      (await api<{ weakAreas: ApiWeakArea[] }>(`/api/topics/${encodeURIComponent(topicId!)}/weak-areas`)).weakAreas,
    enabled: !!userId && !!topicId,
  });
}

/** "Three things changed": the Adapted screen's headline, from the server's own list. */
export function changesHeadline(count: number): string {
  if (count === 0) return 'Nothing needed to move';
  if (count === 1) return 'One thing changed';
  const words = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  return `${words[count - 2] ?? count} things changed`;
}

/** An idempotency key for one rating: the same key sent twice is the same rating (§8c). */
export function ratingKey(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
