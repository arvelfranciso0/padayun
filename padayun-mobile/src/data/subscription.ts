import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { PurchasesPackage } from 'react-native-purchases';

import { api, ApiError } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { shortDay, today } from '@/lib/calendar-date';
import { buy, plansOnSale, purchasesAvailable, restore } from '@/lib/purchases';

/** GET /api/subscription: Free or Plus, and what the student holds against the free limits. */
export type ApiSubscription = {
  plan: 'free' | 'plus';
  /** The latest Plus, even one that has ended. Null: never had it. */
  plus: {
    productId: string;
    periodType: 'trial' | 'intro' | 'normal' | 'promotional' | 'prepaid';
    store: string;
    sandbox: boolean;
    expiresAt: string | null;
    willRenew: boolean;
    billingIssue: boolean;
    managementUrl: string | null;
  } | null;
  /** `max` null: no limit. */
  limits: { topics: { used: number; max: number | null }; pages: { used: number; max: number | null } };
  /** Whether the server can confirm a purchase. */
  purchases: boolean;
};

/** The error code a free limit answers with: the app takes it to the paywall (CLAUDE.md §7). */
export const QUOTA_EXCEEDED = 'quota_exceeded';

export const isQuotaError = (err: unknown) => err instanceof ApiError && err.code === QUOTA_EXCEEDED;

const keys = {
  status: (userId: string | undefined) => ['subscription', userId ?? 'signed-out'] as const,
  plans: (userId: string | undefined) => ['subscription', userId ?? 'signed-out', 'plans'] as const,
};

const useUserId = () => authClient.useSession().data?.user.id;

/** After a topic or a file changes: what the student holds against the limits changed too. */
export function refreshSubscription(queryClient: QueryClient, userId: string | undefined) {
  return queryClient.invalidateQueries({ queryKey: keys.status(userId), exact: true });
}

/** The student's plan, from padayun-backend: the only word on what they may do (§6). */
export function useSubscription() {
  const userId = useUserId();
  return useQuery({
    queryKey: keys.status(userId),
    queryFn: () => api<ApiSubscription>('/api/subscription'),
    enabled: !!userId,
  });
}

/** True when the student is on Free and has used the whole of that limit. */
export function atLimit(sub: ApiSubscription | undefined, limit: 'topics' | 'pages') {
  const l = sub?.limits[limit];
  return l !== undefined && l.max !== null && l.used >= l.max;
}

/** Whether the app can sell Plus here: a key in this build, and a server that can confirm it. */
export const canSell = (sub: ApiSubscription | undefined) => purchasesAvailable && sub?.purchases === true;

/** The plans on sale, from the store through RevenueCat. Only asked for where they can be bought. */
export function usePlansOnSale(enabled: boolean) {
  const userId = useUserId();
  return useQuery({
    queryKey: keys.plans(userId),
    queryFn: () => plansOnSale(userId!),
    enabled: enabled && !!userId,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

/**
 * The store has taken the payment: ask padayun-backend to check with
 * RevenueCat now, rather than wait for the webhook. `confirmed` false: the
 * server couldn't check yet; the purchase is safe, and Plus shows once it has.
 */
async function confirmWithServer(queryClient: QueryClient, userId: string): Promise<{ confirmed: boolean }> {
  try {
    const sub = await api<ApiSubscription>('/api/subscription/refresh', { method: 'POST' });
    queryClient.setQueryData(keys.status(userId), sub);
    return { confirmed: sub.plan === 'plus' };
  } catch (err) {
    if (err instanceof ApiError && err.status >= 500) return { confirmed: false };
    throw err;
  }
}

/** Buys a plan, then has the server confirm it. */
export function useBuyPlus() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (plan: PurchasesPackage) => {
      const { cancelled } = await buy(userId!, plan);
      if (cancelled) return { cancelled: true, confirmed: false };
      return { cancelled: false, ...(await confirmWithServer(queryClient, userId!)) };
    },
  });
}

/** Restores purchases from the store account, then has the server confirm what it finds. */
export function useRestorePlus() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await restore(userId!);
      return confirmWithServer(queryClient, userId!);
    },
  });
}

/** Asks the server to check with RevenueCat again, after a purchase it couldn't confirm at once. */
export function useCheckPlus() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: () => confirmWithServer(queryClient, userId!) });
}

/** The day Plus ends or renews, as the app shows dates: "Sat 6 Sep". */
export const plusDay = (iso: string) => shortDay(today(new Date(iso)));
