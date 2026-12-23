import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { type CalendarDate, today } from '@/lib/calendar-date';
import { forgetOtherUsersIn, loadJson, saveJson } from '@/lib/device-store';

import { type ApiAdaptation, type Level, ratingKey, refreshAfterAdapting } from './adapt';
import { planKeys } from './plan-keys';
import { type SessionType, sessionTitle } from './plans';

/**
 * Tonight (CLAUDE.md §8c). The player is used at night, often on mobile
 * data, so two things must hold without a connection:
 *
 * - Tonight's sessions, concept cards and all, are kept on this device each
 *   time they're fetched, and shown from there when the network isn't.
 * - Finishing a session is written to an outbox on this device first, then
 *   sent. Whatever isn't sent yet goes on the next chance: the app coming
 *   back to the foreground, the network coming back, the next start. The
 *   server records a session's finish once, so sending it twice is harmless.
 *
 * - A rating goes the same way: on the session's finish in the outbox, or
 *   on its own if the finish was sent already, with a key so sending it
 *   twice is one rating. The server finishes the session as it rates it.
 *
 * Finishing and rating show at once. What the plan does in answer to a
 * rating comes from the server, never from here: until it has answered,
 * the app says the rating is waiting to send, and shows no changes.
 */

type Pages = { start: number; end: number } | null;

/** A concept card. Names, ledes and focus points come from the student's own files: text only (§6). */
export type ApiConceptCard = { id: string; name: string; lede: string; focusPoints: string[]; pages: Pages };

export type ApiTonightSession = {
  id: string;
  /** The night it was planned for: tonight, or an earlier one left undone. */
  on: CalendarDate;
  type: SessionType;
  minutes: number;
  part: number;
  parts: number;
  completedOn: CalendarDate | null;
  /** How the student rated it, once they have. Asked for only until then. */
  rating: Level | null;
  topic: { id: string; name: string; kind: string; deadline: CalendarDate };
  section: { id: string; title: string; fileName: string | null; pages: Pages };
  concepts: ApiConceptCard[];
};

export type ApiTonight = {
  today: CalendarDate;
  /** Tonight's sessions, done or not. */
  sessions: ApiTonightSession[];
  /** Sessions from earlier nights not done yet: carried, not dropped (§2). */
  missed: ApiTonightSession[];
};

export type Tonight = ApiTonight & {
  /** When this copy was saved on the device, if it's shown because the network isn't there; null when fresh. */
  savedAt: number | null;
};

type Saved = { tonight: ApiTonight; savedAt: number };

/**
 * A copy saved on an earlier day, read on a later one: what was tonight
 * then is an earlier night now, so its undone sessions count as missed.
 */
export function asOf(saved: ApiTonight, day: CalendarDate): ApiTonight {
  if (saved.today >= day) return saved;
  return {
    today: day,
    sessions: [],
    missed: [...saved.missed, ...saved.sessions.filter((s) => !s.completedOn)],
  };
}

export function tonightOptions(userId: string | undefined, day: CalendarDate) {
  return queryOptions({
    queryKey: planKeys.tonight(userId, day),
    queryFn: async (): Promise<Tonight> => {
      try {
        const fresh = await api<ApiTonight>(`/api/tonight?today=${encodeURIComponent(day)}`);
        await saveJson('tonight', userId!, { tonight: fresh, savedAt: Date.now() } satisfies Saved).catch(() => undefined);
        return { ...fresh, savedAt: null };
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 0)) throw error;
        const saved = await loadJson<Saved>('tonight', userId!);
        if (!saved?.tonight) throw error;
        return { ...asOf(saved.tonight, day), savedAt: saved.savedAt };
      }
    },
    // Run the query even when the platform says it's offline: offline is
    // exactly when the saved copy is needed, and the query reads it.
    networkMode: 'always',
    enabled: !!userId,
  });
}

const useUserId = () => authClient.useSession().data?.user.id;

/**
 * Tonight's sessions and the missed ones, with any finished on this device
 * but not yet sent shown as finished. `waiting` holds the ids of those.
 */
export function useTonight() {
  const userId = useUserId();
  const query = useQuery(tonightOptions(userId, today()));
  const pending = usePending(userId);
  const waiting = new Set(pending.map((p) => p.sessionId));
  const doneOn = new Map(pending.map((p) => [p.sessionId, p.doneOn]));
  const rated = new Map(pending.flatMap((p) => (p.rating ? [[p.sessionId, p.rating.level] as const] : [])));

  const tonight: Tonight | undefined = query.data && {
    ...query.data,
    sessions: query.data.sessions.map((s) => ({
      ...s,
      completedOn: s.completedOn ?? doneOn.get(s.id) ?? null,
      rating: s.rating ?? rated.get(s.id) ?? null,
    })),
    missed: query.data.missed.filter((s) => !waiting.has(s.id)),
  };
  return { query, tonight, waiting };
}

// ——— The outbox ———

/** A rating as the outbox holds it. `key` makes sending it again the same rating. */
type QueuedRating = { level: Level; hardTags: string[]; key: string };

/** A finished session, and maybe its rating, not yet confirmed by the server. */
type Pending = { sessionId: string; doneOn: CalendarDate; queuedAt: number; rating?: QueuedRating };

/** Whether two outbox entries are the same send: a rating added meanwhile makes it a new one. */
const sameSend = (a: Pending, b: Pending) => a.sessionId === b.sessionId && a.rating?.key === b.rating?.key;

const EMPTY: Pending[] = [];
const pendingByUser = new Map<string, Pending[]>();
const loading = new Map<string, Promise<Pending[]>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function pendingFor(userId: string): Promise<Pending[]> {
  const known = pendingByUser.get(userId);
  if (known) return Promise.resolve(known);
  let load = loading.get(userId);
  if (!load) {
    load = loadJson<Pending[]>('outbox', userId).then((saved) => {
      const items = pendingByUser.get(userId) ?? (Array.isArray(saved) ? saved : []);
      pendingByUser.set(userId, items);
      notify();
      return items;
    });
    loading.set(userId, load);
  }
  return load;
}

// One change at a time, each saved before the next reads, so none is lost.
let chain: Promise<unknown> = Promise.resolve();
function updatePending(userId: string, change: (items: Pending[]) => Pending[]): Promise<void> {
  const run = chain.then(async () => {
    const next = change(await pendingFor(userId));
    await saveJson('outbox', userId, next);
    pendingByUser.set(userId, next);
    notify();
  });
  chain = run.catch(() => undefined);
  return run;
}

function usePending(userId: string | undefined): Pending[] {
  useEffect(() => {
    if (userId) void pendingFor(userId);
  }, [userId]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => (userId ? (pendingByUser.get(userId) ?? EMPTY) : EMPTY),
  );
}

/**
 * Finishing a session: saved on this device before anything else, then
 * sent. Resolves once it's safe on the device, whether or not it's sent.
 */
export function useFinishSession() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return async (sessionId: string) => {
    if (!userId) return;
    await updatePending(userId, (items) =>
      items.some((p) => p.sessionId === sessionId) ? items : [...items, { sessionId, doneOn: today(), queuedAt: Date.now() }],
    );
    void sendFinished(userId, queryClient);
  };
}

/**
 * Rating a session: saved on this device first, on the session's finish if
 * that's still waiting, then sent. A session already rated here keeps its
 * first rating: the server would refuse a second.
 */
export function useRateSession() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return async (session: { id: string; completedOn: CalendarDate | null }, rating: { level: Level; hardTags: string[] }) => {
    if (!userId) return;
    const queued: QueuedRating = { ...rating, key: ratingKey() };
    await updatePending(userId, (items) => {
      const mine = items.find((p) => p.sessionId === session.id);
      if (mine?.rating) return items;
      if (mine) return items.map((p) => (p === mine ? { ...p, rating: queued } : p));
      return [...items, { sessionId: session.id, doneOn: session.completedOn ?? today(), queuedAt: Date.now(), rating: queued }];
    });
    void sendFinished(userId, queryClient);
  };
}

// ——— What the server answered to a rating, for the Adapted screen ———

/** The plan's answer to a rating: the adaptation, or why the server refused it. Kept for this run of the app. */
export type RatingAnswer = { adaptation: ApiAdaptation } | { refused: string };

const answers = new Map<string, RatingAnswer>();
const answerKey = (userId: string, sessionId: string) => `${userId}:${sessionId}`;

/** The server's answer to this session's rating, once it has come: undefined while it's waiting (or wasn't sent from here). */
export function useRatingAnswer(sessionId: string | undefined): RatingAnswer | undefined {
  const userId = useUserId();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => (userId && sessionId ? answers.get(answerKey(userId, sessionId)) : undefined),
  );
}

/** Whether this session's finish or rating is still on the device, waiting to send. */
export function useIsWaiting(sessionId: string | undefined): boolean {
  const userId = useUserId();
  return usePending(userId).some((p) => p.sessionId === sessionId);
}

type SendJob = { userId: string; queryClient: QueryClient };
let sending = false;
let sendNext: SendJob | undefined;

/**
 * Sends what the outbox holds, oldest first, stopping at the first that
 * can't go yet. One run at a time: a call during a run queues one more.
 */
export async function sendFinished(userId: string, queryClient: QueryClient): Promise<void> {
  if (sending) {
    sendNext = { userId, queryClient };
    return;
  }
  sending = true;
  try {
    let job: SendJob | undefined = { userId, queryClient };
    while (job) {
      sendNext = undefined;
      await sendOnce(job.userId, job.queryClient);
      job = sendNext;
    }
  } finally {
    sending = false;
  }
}

async function sendOnce(userId: string, queryClient: QueryClient) {
  let sent = false;
  for (const item of await pendingFor(userId)) {
    try {
      const id = encodeURIComponent(item.sessionId);
      if (item.rating) {
        const { adaptation } = await api<{ adaptation: ApiAdaptation }>(`/api/sessions/${id}/feedback`, {
          method: 'POST',
          // `today` is the day it's sent: a rating queued offline last night is still last night's.
          body: { ...item.rating, doneOn: item.doneOn, today: today() },
        });
        answers.set(answerKey(userId, item.sessionId), { adaptation });
      } else {
        await api(`/api/sessions/${id}/complete`, { method: 'POST', body: { doneOn: item.doneOn } });
      }
    } catch (error) {
      // Offline, signed out, busy or a server fault: it keeps, for next time.
      if (!(error instanceof ApiError) || error.status === 0 || error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500) {
        break;
      }
      // Any other refusal is for good: the plan was rebuilt and the session is
      // gone, it can't be finished yet, or another device rated it first.
      // Sending it again can't succeed.
      if (item.rating) answers.set(answerKey(userId, item.sessionId), { refused: error.message });
    }
    // Only this send: a rating added to it meanwhile stays, and goes next.
    await updatePending(userId, (items) => items.filter((p) => !sameSend(p, item)));
    sent = true;
  }
  if (sent) {
    await refreshAfterAdapting(queryClient, userId);
  }
}

/**
 * Keeps the device in step while signed in: sends finished sessions and
 * refreshes tonight's copy at start, when the app comes back to the
 * foreground, and when the network comes back. Mounted once, in the signed-in layout.
 */
export function useTonightSync() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const sync = () => {
      void sendFinished(userId, queryClient);
      void queryClient.prefetchQuery(tonightOptions(userId, today()));
    };
    sync();
    const network = Network.addNetworkStateListener((state) => {
      if (state.isConnected) sync();
    });
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      network.remove();
      app.remove();
    };
  }, [userId, queryClient]);
}

/**
 * Deletes every other account's saved copy of tonight (every account's, on
 * logging out): their study notes aren't the next person's to read. Their
 * unsent finishes stay, holding only ids and dates, and go when they're
 * back.
 */
export function forgetOtherTonights(keep: string | undefined) {
  return forgetOtherUsersIn('tonight', keep).catch(() => undefined);
}

/**
 * Where rating a session goes: everything Feedback shows comes along, so it
 * needs no network and no list to find the session in. A session finished
 * on an earlier night has left Tonight's list by the time it's rated.
 */
export function feedbackRoute(session: ApiTonightSession) {
  return {
    pathname: '/feedback' as const,
    params: {
      id: session.id,
      title: sessionTitle(session),
      type: session.type,
      minutes: String(session.minutes),
      doneOn: session.completedOn ?? today(),
    },
  };
}

/** "p. 12–14", or "p. 12" for one page. */
export function pagesLabel(pages: Pages): string | null {
  if (!pages) return null;
  return pages.start === pages.end ? `p. ${pages.start}` : `p. ${pages.start}–${pages.end}`;
}

/** Where a session's material is: "Handout 3.pdf · p. 12–14 · Part 1 of 2". */
export function sessionSource(session: ApiTonightSession): string {
  const pages = session.concepts.length
    ? spanOf(session.concepts.map((c) => c.pages))
    : session.section.pages;
  return [session.section.fileName, pagesLabel(pages), session.parts > 1 ? `Part ${session.part} of ${session.parts}` : null]
    .filter(Boolean)
    .join(' · ');
}

/** The pages from the first to the last of several ranges, or null when none is known. */
function spanOf(ranges: Pages[]): Pages {
  const known = ranges.filter((r): r is NonNullable<Pages> => r !== null);
  if (!known.length) return null;
  return { start: Math.min(...known.map((r) => r.start)), end: Math.max(...known.map((r) => r.end)) };
}
