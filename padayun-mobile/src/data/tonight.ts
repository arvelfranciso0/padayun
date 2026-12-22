import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { type CalendarDate, today } from '@/lib/calendar-date';
import { forgetOtherUsersIn, loadJson, saveJson } from '@/lib/device-store';

import { planKeys, refreshPlans } from './plan-keys';
import type { SessionType } from './plans';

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
 * Finishing shows at once. Anything the plan does in answer (the feedback
 * loop, milestone 9) comes from the server, never from here.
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

  const tonight: Tonight | undefined = query.data && {
    ...query.data,
    sessions: query.data.sessions.map((s) => (s.completedOn ? s : { ...s, completedOn: doneOn.get(s.id) ?? null })),
    missed: query.data.missed.filter((s) => !waiting.has(s.id)),
  };
  return { query, tonight, waiting };
}

// ——— The outbox ———

/** A finished session not yet confirmed by the server. */
type Pending = { sessionId: string; doneOn: CalendarDate; queuedAt: number };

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
      await api(`/api/sessions/${encodeURIComponent(item.sessionId)}/complete`, {
        method: 'POST',
        body: { doneOn: item.doneOn },
      });
    } catch (error) {
      // Offline, signed out, busy or a server fault: it keeps, for next time.
      if (!(error instanceof ApiError) || error.status === 0 || error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500) {
        break;
      }
      // Any other refusal is for good: the plan was rebuilt and the session is
      // gone, or it can't be finished yet. Sending it again can't succeed.
    }
    await updatePending(userId, (items) => items.filter((p) => p.sessionId !== item.sessionId));
    sent = true;
  }
  if (sent) {
    await refreshPlans(queryClient, userId);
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
