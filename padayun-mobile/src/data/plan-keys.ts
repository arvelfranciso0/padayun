import type { QueryClient } from '@tanstack/react-query';

/**
 * Query keys for plans and the calendar, apart from data/plans.ts so the
 * topic, analysis and material modules can refresh them without importing
 * it (and it imports theirs).
 */
export const planKeys = {
  all: (userId: string | undefined) => ['plan', userId ?? 'signed-out'] as const,
  one: (userId: string | undefined, topicId: string) => ['plan', userId ?? 'signed-out', topicId] as const,
  calendarAll: (userId: string | undefined) => ['calendar', userId ?? 'signed-out'] as const,
  calendar: (userId: string | undefined, from: string, to: string) => ['calendar', userId ?? 'signed-out', from, to] as const,
  tonightAll: (userId: string | undefined) => ['tonight', userId ?? 'signed-out'] as const,
  tonight: (userId: string | undefined, day: string) => ['tonight', userId ?? 'signed-out', day] as const,
};

/**
 * After a write that changes what a plan says (minutes a night, rest days,
 * sections kept, files removed, a session finished): every plan, calendar
 * and tonight read for this user asks the server again, which says
 * whether a plan is now out of date.
 */
export function refreshPlans(queryClient: QueryClient, userId: string | undefined) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: planKeys.all(userId) }),
    queryClient.invalidateQueries({ queryKey: planKeys.calendarAll(userId) }),
    queryClient.invalidateQueries({ queryKey: planKeys.tonightAll(userId) }),
  ]);
}
