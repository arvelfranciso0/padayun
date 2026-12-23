import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, ApiError } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { addYears, type CalendarDate, daysBetween, shortDay, today, weekdayPlural } from '@/lib/calendar-date';
import { forgetTopicFiles } from '@/lib/picked-files';

import { type CoverKey, KIND_COVER } from './images';
import { refreshPlans } from './plan-keys';
import { refreshSubscription } from './subscription';

/** The API's topic kinds, in the wizard's order. */
export const TOPIC_KINDS = ['exam', 'discussion', 'presentation', 'assignment', 'certification', 'personal'] as const;
export type TopicKind = (typeof TOPIC_KINDS)[number];

export const KIND_LABEL: Record<TopicKind, string> = {
  exam: 'Exam',
  discussion: 'Discussion',
  presentation: 'Presentation',
  assignment: 'Assignment',
  certification: 'Certification',
  personal: 'Personal',
};

/** The server's limits, mirrored so the wizard never sends what it would refuse. */
export const TOPIC_NAME_MAX = 120;
export const DEADLINE_MAX_YEARS = 2;

/** A topic as GET /api/topics sends it. */
export type ApiTopic = {
  id: string;
  kind: TopicKind;
  name: string;
  deadline: CalendarDate;
  minutesPerNight: number;
  /** Weekdays off, 0 = Sunday. */
  restWeekdays: number[];
  /** Uploaded files. 0 means the topic still needs materials. */
  materialCount: number;
  /** Files analysis has finished with. */
  analysedCount: number;
  /** Files waiting to be analysed or being analysed now. */
  analysingCount: number;
  /** Whether the scheduler has built a plan: its nights come from GET /api/topics/:id/plan. */
  hasPlan: boolean;
  createdAt: string;
  updatedAt: string;
};

export type NewTopic = Pick<ApiTopic, 'kind' | 'name' | 'deadline' | 'minutesPerNight'>;

/**
 * A name the server takes: something visible once trimmed. Zero-width and
 * control characters alone don't count, as on the server.
 */
export function isUsableName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= TOPIC_NAME_MAX && /[\p{L}\p{N}\p{P}\p{S}]/u.test(trimmed) && !/\p{Cc}/u.test(trimmed);
}

/**
 * Query keys carry the user id, and the root layout clears the cache when the
 * user changes, so one account's topics never show for another.
 */
const keys = {
  list: (userId: string | undefined) => ['topics', userId ?? 'signed-out'] as const,
  one: (userId: string | undefined, id: string) => ['topics', userId ?? 'signed-out', id] as const,
};

/** For other data modules that change what a topic shows (uploads change its material count). */
export const topicKeys = {
  /** Every topic query for this user: the list and each one. */
  all: (userId: string | undefined) => ['topics', userId ?? 'signed-out'] as const,
};

const useUserId = () => authClient.useSession().data?.user.id;

/** The signed-in user's topics, soonest deadline first (the API's order). */
export function useTopics() {
  const userId = useUserId();
  return useQuery({
    queryKey: keys.list(userId),
    queryFn: async () => (await api<{ topics: ApiTopic[] }>('/api/topics')).topics,
    enabled: !!userId,
  });
}

/** One topic. Opened from a list it shows at once, from the list's copy, while the fetch confirms it. */
export function useTopic(id: string | undefined) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: keys.one(userId, id ?? ''),
    queryFn: async () => (await api<{ topic: ApiTopic }>(`/api/topics/${encodeURIComponent(id!)}`)).topic,
    enabled: !!userId && !!id,
    placeholderData: () => queryClient.getQueryData<ApiTopic[]>(keys.list(userId))?.find((t) => t.id === id),
  });
}

export function useCreateTopic() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (topic: NewTopic) =>
      (await api<{ topic: ApiTopic }>('/api/topics', { method: 'POST', body: topic })).topic,
    onSuccess: async (topic) => {
      queryClient.setQueryData(keys.one(userId, topic.id), topic);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.list(userId), exact: true }),
        // One more topic held against the free limit.
        refreshSubscription(queryClient, userId),
      ]);
    },
  });
}

/**
 * Deletes a topic and everything under it: its plan, its files on Padayon
 * (the server purges storage, §6) and every copy still on this device
 * (§8d). Already gone counts as done.
 */
export function useDeleteTopic() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await api(`/api/topics/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
      await forgetTopicFiles(userId!, id);
      return id;
    },
    onSuccess: async (id) => {
      queryClient.removeQueries({ queryKey: keys.one(userId, id) });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.list(userId), exact: true }),
        queryClient.invalidateQueries({ queryKey: ['materials', userId ?? 'signed-out'] }),
        queryClient.invalidateQueries({ queryKey: ['picked', userId ?? 'signed-out'] }),
        refreshPlans(queryClient, userId),
        // Its room goes back to the free limit.
        refreshSubscription(queryClient, userId),
      ]);
    },
  });
}

/** Changes a topic's settings. The deadline isn't one of them: it never moves (CLAUDE.md §2). */
export function useUpdateTopic(id: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (changes: Partial<Pick<ApiTopic, 'minutesPerNight' | 'restWeekdays' | 'name' | 'kind'>>) =>
      (await api<{ topic: ApiTopic }>(`/api/topics/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes })).topic,
    onSuccess: async (topic) => {
      queryClient.setQueryData(keys.one(userId, topic.id), topic);
      // New minutes or rest days can leave the plan out of date.
      await Promise.all([queryClient.invalidateQueries({ queryKey: keys.list(userId), exact: true }), refreshPlans(queryClient, userId)]);
    },
  });
}

/**
 * Where a topic is in the loop. Only `planned` topics have nights to show;
 * the others say plainly where they are instead of showing a fake plan.
 */
export type TopicStage = 'planned' | 'analysed' | 'analysing' | 'uploaded' | 'no-materials';

/** The stage a topic is in, and the line Home shows for it. */
function stageOf(topic: ApiTopic): { stage: TopicStage; note: string } {
  if (topic.hasPlan) {
    return { stage: 'planned', note: topic.analysingCount > 0 ? `Plan ready · reading ${filesLabel(topic.analysingCount)}` : 'Plan ready' };
  }
  if (topic.analysingCount > 0) return { stage: 'analysing', note: `Analysing ${filesLabel(topic.analysingCount)}` };
  if (topic.analysedCount > 0) return { stage: 'analysed', note: `${filesLabel(topic.analysedCount)} analysed` };
  if (topic.materialCount > 0) return { stage: 'uploaded', note: `${filesLabel(topic.materialCount)} · not analysed yet` };
  return { stage: 'no-materials', note: 'No materials yet' };
}

/** What the screens show for a topic, worked out from the API's fields and today's date. */
export type TopicView = {
  id: string;
  kind: TopicKind;
  kindLabel: string;
  title: string;
  /** "Sat 6 Sep", with the year when it isn't this one. */
  when: string;
  /** Days left: 0 on the day, negative once it has passed. */
  days: number;
  /** "12 days", "1 day", "Today", "Passed". */
  daysLabel: string;
  /** Coral is for the deadline, so the countdown turns coral only when it is close. */
  urgent: boolean;
  cover: CoverKey;
  stage: TopicStage;
  /** Uploaded files. */
  materialCount: number;
  /** Files analysed, and files being analysed now. */
  analysedCount: number;
  analysingCount: number;
  note: string;
  blurb: string;
  minutesPerNight: number;
  /** Share learned, 0–1. */
  progress: number;
};

export function viewTopic(topic: ApiTopic, now: CalendarDate = today()): TopicView {
  const days = daysBetween(now, topic.deadline);
  const when = shortDay(topic.deadline, now);
  const kindLabel = KIND_LABEL[topic.kind];

  return {
    id: topic.id,
    kind: topic.kind,
    kindLabel,
    title: topic.name,
    when,
    days,
    daysLabel: days < 0 ? 'Passed' : days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`,
    urgent: days <= 14,
    cover: KIND_COVER[kindLabel] ?? 'human-body',
    ...stageOf(topic),
    materialCount: topic.materialCount,
    analysedCount: topic.analysedCount,
    analysingCount: topic.analysingCount,
    blurb: topic.hasPlan
      ? `${topic.minutesPerNight} minutes a night, ${restDays(topic.restWeekdays)}, planned from your own files. The deadline stays on ${when}.`
      : `${topic.minutesPerNight} minutes a night, ${restDays(topic.restWeekdays)}. Add your handouts, slides or notes and the plan is built from them. The deadline stays on ${when}.`,
    minutesPerNight: topic.minutesPerNight,
    progress: 0,
  };
}

/** "1 file", "3 files". */
export function filesLabel(count: number): string {
  return count === 1 ? '1 file' : `${count} files`;
}

/** "Sundays off", "Saturdays and Sundays off", "no nights off": Monday first, as the week reads. */
export function restDays(weekdays: number[]): string {
  if (weekdays.length === 0) return 'no nights off';
  const names = [...weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(weekdayPlural);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${list} off`;
}

/** The furthest deadline the server accepts from `now`. */
export function latestDeadline(now: CalendarDate = today()): CalendarDate {
  return addYears(now, DEADLINE_MAX_YEARS);
}
