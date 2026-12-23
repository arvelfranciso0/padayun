import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { addDays, type CalendarDate, today, weekday } from '@/lib/calendar-date';

import { planKeys } from './plan-keys';
import { topicKeys } from './topics';

/**
 * Plans (CLAUDE.md §2): built on the server by the scheduler, from the
 * sections the student kept, their minutes a night and their rest days, up
 * to a deadline that never moves. The app shows a plan; it never works one
 * out itself.
 */

export type SessionType = 'learn' | 'practice' | 'review';

export const SESSION_LABEL: Record<SessionType, 'Learn' | 'Practice' | 'Review'> = {
  learn: 'Learn',
  practice: 'Practice',
  review: 'Review',
};

/**
 * One session on one night, as GET /api/topics/:id/plan sends it. The
 * section title and concept names come from the student's own files: show
 * them as text only (§6).
 */
export type ApiPlanSession = {
  id: string;
  on: CalendarDate;
  type: SessionType;
  minutes: number;
  /** Where a session split across nights is: part 2 of 3. */
  part: number;
  parts: number;
  /** The student's date when they finished it, or null. */
  completedOn: CalendarDate | null;
  section: { id: string; title: string; fileName: string | null };
  concepts: { id: string; name: string }[];
};

export type ApiPlan = {
  id: string;
  builtAt: string;
  startsOn: CalendarDate;
  minutesPerNight: number;
  restWeekdays: number[];
  neededMinutes: number;
  /** The minutes, rest days or sections kept have changed since it was built: building again brings it up to date. */
  stale: boolean;
  /** Minutes of work the nights left can't hold since the plan last adapted: 0 when it fits, more means Won't fit. */
  shortBy: number;
  sessions: ApiPlanSession[];
};

const useUserId = () => authClient.useSession().data?.user.id;

/** A topic's plan, or null before one is built. */
export function usePlan(topicId: string | undefined, { enabled = true }: { enabled?: boolean } = {}) {
  const userId = useUserId();
  return useQuery({
    queryKey: planKeys.one(userId, topicId ?? ''),
    queryFn: async () => (await api<{ plan: ApiPlan | null }>(`/api/topics/${encodeURIComponent(topicId!)}/plan`)).plan,
    enabled: enabled && !!userId && !!topicId,
  });
}

/**
 * Builds the topic's plan from today, in place of any it had. The server
 * refuses, with its reason, when the work doesn't fit the nights left: the
 * deadline doesn't move, so the student changes minutes or sections.
 */
export function useBuildPlan(topicId: string) {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (
        await api<{ plan: ApiPlan }>(`/api/topics/${encodeURIComponent(topicId)}/plan`, {
          method: 'POST',
          body: { today: today() },
        })
      ).plan,
    onSuccess: async (plan) => {
      queryClient.setQueryData(planKeys.one(userId, topicId), plan);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: topicKeys.all(userId) }),
        queryClient.invalidateQueries({ queryKey: planKeys.calendarAll(userId) }),
        queryClient.invalidateQueries({ queryKey: planKeys.tonightAll(userId) }),
      ]);
    },
  });
}

/** A night's planned work, as the calendar reads it: each topic's minutes that night. */
export type ApiCalendarDay = { date: CalendarDate; topicId: string; name: string; minutes: number; sessions: number };
export type ApiDeadline = { date: CalendarDate; topicId: string; name: string; kind: string };

/** The student's planned minutes night by night across all their topics, and the deadlines, between two dates. */
export function useCalendar(from: CalendarDate, to: CalendarDate) {
  const userId = useUserId();
  return useQuery({
    queryKey: planKeys.calendar(userId, from, to),
    queryFn: () =>
      api<{ days: ApiCalendarDay[]; deadlines: ApiDeadline[] }>(
        `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    enabled: !!userId,
  });
}

/**
 * Every day from the plan's first night to the eve of the deadline:
 * `study` with its sessions, `rest` on a rest weekday, `free` on a study
 * night the plan didn't need (the work was done sooner).
 */
export type PlanNight = {
  date: CalendarDate;
  kind: 'study' | 'rest' | 'free';
  minutes: number;
  sessions: ApiPlanSession[];
};

export function planNights(plan: ApiPlan, deadline: CalendarDate): PlanNight[] {
  const byDate = new Map<CalendarDate, ApiPlanSession[]>();
  for (const s of plan.sessions) byDate.set(s.on, [...(byDate.get(s.on) ?? []), s]);
  const nights: PlanNight[] = [];
  for (let date = plan.startsOn; date < deadline; date = addDays(date, 1)) {
    const sessions = byDate.get(date) ?? [];
    const kind = sessions.length ? 'study' : plan.restWeekdays.includes(weekday(date)) ? 'rest' : 'free';
    nights.push({ date, kind, minutes: sessions.reduce((sum, s) => sum + s.minutes, 0), sessions });
  }
  return nights;
}

/**
 * What a session is called: a Learn session by the concepts it covers
 * ("Reflex arc", or "Neurons + 2 more"), a review or a section with no
 * concepts by its section.
 */
export function sessionTitle(session: ApiPlanSession): string {
  const [first, ...rest] = session.concepts;
  if (session.type !== 'learn' || !first) return session.section.title;
  return rest.length ? `${first.name} + ${rest.length} more` : first.name;
}

/** "Part 2 of 3" for a session split across nights; nothing for a whole one. */
export function partLabel(session: ApiPlanSession): string | undefined {
  return session.parts > 1 ? `Part ${session.part} of ${session.parts}` : undefined;
}
