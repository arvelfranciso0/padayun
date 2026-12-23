import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import Purchases, { type PurchasesPackage } from 'react-native-purchases';

/**
 * RevenueCat in the app (CLAUDE.md §8e). Buying goes through the store; what
 * a student may do is only ever what padayun-backend says, never this SDK's
 * own cache (§6).
 *
 * In Expo Go and on web the SDK has no store to talk to and runs in its
 * "Browser Mode", which only accepts a Test Store key: real App Store and
 * Play purchases need a development build. The keys are RevenueCat's public
 * SDK keys, made to ship inside an app. Without one for where the app runs,
 * nothing is offered.
 */
const browserMode = Platform.OS === 'web' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// Read one by one: Expo inlines EXPO_PUBLIC_ values only when they're named in full.
const KEY = browserMode
  ? process.env.EXPO_PUBLIC_REVENUECAT_TEST_KEY
  : Platform.OS === 'ios'
    ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
    : process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;

/** Whether this build can buy at all. */
export const purchasesAvailable = typeof KEY === 'string' && KEY.length > 0;

/** The account the SDK is configured for, so a change of account logs in as the new one. */
let configuredFor: string | undefined;

/**
 * Sets the SDK up as this account: purchases are tied to padayun-backend's
 * user id, which is how the server finds them (src/billing on the backend).
 */
async function asUser(userId: string) {
  if (!purchasesAvailable) throw new Error('Subscriptions aren’t set up in this build.');
  if (configuredFor === undefined) {
    Purchases.configure({ apiKey: KEY!, appUserID: userId });
  } else if (configuredFor !== userId) {
    await Purchases.logIn(userId);
  }
  configuredFor = userId;
}

/** The plans on sale now, in the order RevenueCat's current offering lists them. */
export async function plansOnSale(userId: string): Promise<PurchasesPackage[]> {
  await asUser(userId);
  const offerings = await Purchases.getOfferings();
  return offerings.current?.availablePackages ?? [];
}

/** Buys a plan. `cancelled`: the student closed the store's sheet, which isn't an error. */
export async function buy(userId: string, plan: PurchasesPackage): Promise<{ cancelled: boolean }> {
  await asUser(userId);
  try {
    await Purchases.purchasePackage(plan);
    return { cancelled: false };
  } catch (err) {
    if (typeof err === 'object' && err !== null && (err as { userCancelled?: unknown }).userCancelled === true) {
      return { cancelled: true };
    }
    throw err;
  }
}

/** Asks the store for anything this store account already bought, such as Plus bought on another phone. */
export async function restore(userId: string): Promise<void> {
  await asUser(userId);
  await Purchases.restorePurchases();
}

/** How long a plan's free trial is, in days, if it has one. */
export function freeTrialDays(plan: PurchasesPackage): number | null {
  const { introPrice, defaultOption } = plan.product;
  const days = (unit: string | undefined, count: number) =>
    unit === 'DAY' ? count : unit === 'WEEK' ? count * 7 : unit === 'MONTH' ? count * 30 : unit === 'YEAR' ? count * 365 : null;
  if (introPrice && introPrice.price === 0) return days(introPrice.periodUnit, introPrice.periodNumberOfUnits * introPrice.cycles);
  const free = defaultOption?.freePhase?.billingPeriod;
  return free ? days(free.unit, free.value) : null;
}

/** "a month", "4 months", "12 months", from a store's ISO 8601 period such as P1M or P1Y. */
export function perPeriod(iso: string | null): string {
  const match = /^P(\d+)([DWMY])$/.exec(iso ?? '');
  if (!match) return '';
  const n = Number(match[1]);
  const months = match[2] === 'Y' ? n * 12 : match[2] === 'M' ? n : null;
  if (months !== null) return months === 1 ? 'a month' : `${months} months`;
  const unit = match[2] === 'W' ? 'week' : 'day';
  return n === 1 ? `a ${unit}` : `${n} ${unit}s`;
}
