import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';
import { PACKAGE_TYPE, type PurchasesPackage } from 'react-native-purchases';

import { GlassPill, HeroScreen, Icon, InkPanel, LoadError, Loading, PrimaryButton, Txt } from '@/components/pad';
import { Elevation, Radius } from '@/constants/theme';
import { PLANS } from '@/data/fixtures';
import { COVERS } from '@/data/images';
import {
  type ApiSubscription,
  canSell,
  plusDay,
  useBuyPlus,
  useCheckPlus,
  usePlansOnSale,
  useRestorePlus,
  useSubscription,
} from '@/data/subscription';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { addDays, shortDay, today } from '@/lib/calendar-date';
import { freeTrialDays, perPeriod, purchasesAvailable } from '@/lib/purchases';

/** Why the paywall opened: a free limit the student just met, or neither (opened from Account). */
type Reason = 'topics' | 'pages';

const STORE = Platform.OS === 'ios' ? 'the App Store' : Platform.OS === 'android' ? 'Google Play' : 'your app store';

/**
 * What Plus adds. Free has every feature (the plan adapting, Won't fit, weak
 * areas): Plus lifts its two limits, and nothing here may suggest otherwise.
 */
const PLUS_ADDS: [string, boolean][] = [
  ['Every deadline planned at once, not one topic at a time', true],
  ['All your material read: no 20-page limit', true],
  ['The same plan that adapts to how each night went', true],
  ['Free plan: one topic, 20 pages of material', false],
];

/** A plan as a row shows it, whether from the store or, where nothing can be bought, the list prices. */
type PlanRow = { id: string; name: string; price: string; per: string; note: string; save: string };

/** Subscribe's ✕ dismisses to Home. */
export default function Subscribe() {
  const { reason } = useLocalSearchParams<{ reason?: Reason }>();
  const sub = useSubscription();
  const close = () => router.replace('/');

  if (!sub.data) {
    return (
      <HeroScreen source={COVERS['night-desk']} heroHeight={290} backIcon="close" onBack={close}>
        {sub.isError ? (
          <LoadError message={errorMessage(sub.error)} onRetry={() => sub.refetch()} />
        ) : (
          <Loading label="Checking your plan" />
        )}
      </HeroScreen>
    );
  }
  return sub.data.plan === 'plus' ? <OnPlus sub={sub.data} onClose={close} /> : <Choose sub={sub.data} reason={reason} onClose={close} />;
}

/** The paywall: what Free covers, what the student holds, and the plans. */
function Choose({ sub, reason, onClose }: { sub: ApiSubscription; reason: Reason | undefined; onClose: () => void }) {
  const p = usePalette();
  const sellable = canSell(sub);
  const plans = usePlansOnSale(sellable);
  const buyPlus = useBuyPlus();
  const restorePlus = useRestorePlus();
  const check = useCheckPlus();
  const [chosenId, setChosenId] = useState<string | undefined>(undefined);

  const onSale = plans.data ?? [];
  const rows: PlanRow[] = sellable && onSale.length > 0 ? onSale.map((pkg) => rowFor(pkg, onSale)) : PLANS;
  const chosen = onSale.find((pkg) => pkg.identifier === (chosenId ?? defaultPlan(onSale)?.identifier));
  // List prices that can't be bought show none chosen, so nothing looks picked that can't be.
  const selectedId = chosen?.identifier;
  const trialDays = chosen ? freeTrialDays(chosen) : null;
  const waiting = buyPlus.data?.cancelled === false && !buyPlus.data.confirmed && check.data?.confirmed !== true;

  const { topics, pages } = sub.limits;
  // The reason is only said where the numbers still bear it out, so the lead is never untrue.
  const lead =
    reason === 'topics' && topics.used > 0
      ? 'Free covers one topic at a time, and you have one. Plus plans every deadline at once.'
      : reason === 'pages' && pages.used > 0
        ? `Free covers ${pages.max} pages of material, and yours use ${pages.used}. Plus reads all of it.`
        : reason === 'pages'
          ? `Free covers ${pages.max} pages of material. Plus reads all of it, however long.`
          : `Free covers one topic and ${pages.max} pages of material. Plus lifts both. The plan adapts the same way on either.`;

  // Why nothing can be bought here, said plainly, in place of a button that would fail.
  const unavailable = !purchasesAvailable
    ? 'Subscriptions aren’t set up in this build of the app yet, so nothing can be bought or charged here.'
    : !sub.purchases
      ? 'Subscriptions aren’t set up on Padayon’s server yet, so nothing can be bought or charged here.'
      : plans.isError
        ? 'We couldn’t load the plans from the store. Check your connection and try again.'
        : plans.isSuccess && onSale.length === 0
          ? 'No plans are on sale right now. Try again later.'
          : null;

  const finePrint = chosen
    ? trialDays
      ? `${trialDays} days free, then ${chosen.product.priceString} ${perPeriod(chosen.product.subscriptionPeriod)}. Cancel before ${shortDay(addDays(today(), trialDays))} and you pay nothing.`
      : `${chosen.product.priceString} ${perPeriod(chosen.product.subscriptionPeriod)}, renewing until you cancel in ${STORE}.`
    : ''; // When nothing can be sold, the reason is said once, under the plans.

  const footer = waiting ? (
    <>
      <PrimaryButton label={check.isPending ? 'Checking…' : 'Check again'} onPress={() => check.mutate()} disabled={check.isPending} />
      <Txt size={12} lh={17} color={p.dim} style={{ textAlign: 'center' }}>
        Your purchase went through. We’re still confirming it with the store: Plus shows here once we have.
      </Txt>
    </>
  ) : (
    <>
      <PrimaryButton
        label={
          buyPlus.isPending
            ? 'Opening the store…'
            : !chosen
              ? plans.isLoading
                ? 'Loading the plans…'
                : 'Not available here yet'
              : trialDays
                ? `Start ${trialDays} days free`
                : `Subscribe for ${chosen.product.priceString}`
        }
        onPress={chosen ? () => buyPlus.mutate(chosen) : undefined}
        disabled={!chosen || buyPlus.isPending || restorePlus.isPending}
      />
      {buyPlus.isError || restorePlus.isError || check.isError ? (
        <Txt size={12.5} lh={17} color={p.flare} style={{ textAlign: 'center' }}>
          {restorePlus.isError
            ? `We couldn’t restore a purchase from ${STORE}. Check you’re signed in there with the account that bought Plus.`
            : `The store didn’t complete that. Try again, or check your payment method in ${STORE}.`}
        </Txt>
      ) : restorePlus.data && !restorePlus.data.confirmed ? (
        <Txt size={12.5} lh={17} color={p.dim} style={{ textAlign: 'center' }}>
          {`We didn’t find Plus on this ${STORE} account.`}
        </Txt>
      ) : finePrint ? (
        <Txt size={12} lh={17} color={p.dim} style={{ textAlign: 'center' }}>
          {finePrint}
        </Txt>
      ) : null}
    </>
  );

  return (
    <HeroScreen
      source={COVERS['night-desk']}
      heroHeight={290}
      backIcon="close"
      onBack={onClose}
      overlay={
        <View style={{ gap: 10 }}>
          {trialDays ? (
            <GlassPill>
              <Txt role="mono" size={10.5} tracking={1.2} color="#fff">
                {`${trialDays} DAYS FREE`}
              </Txt>
            </GlassPill>
          ) : null}
          <Txt role="display" size={30} lh={34} tracking={-1.1} color="#fff">
            Plan every deadline.
          </Txt>
        </View>
      }
      footer={footer}>
      <View style={{ paddingHorizontal: 22, gap: 10 }}>
        <Txt size={15} lh={22} color={p.dim}>
          {lead}
        </Txt>
        <Txt role="mono" size={10.5} tracking={1} color={p.dim}>
          {`ON FREE · ${topics.used} OF ${topics.max} TOPIC${topics.max === 1 ? '' : 'S'} · ${pages.used} OF ${pages.max} PAGES`}
        </Txt>
      </View>

      {sellable && plans.isLoading ? (
        <Loading label="Loading the plans" />
      ) : (
        <View style={{ paddingHorizontal: 20, gap: 10 }} accessibilityRole="radiogroup">
          {rows.map((row) => (
            <PlanChoice
              key={row.id}
              row={row}
              on={row.id === selectedId}
              // List prices, where nothing can be bought, are shown but can't be chosen.
              onPress={chosen ? () => setChosenId(row.id) : undefined}
            />
          ))}
          {unavailable && !plans.isError ? (
            <Txt size={13} lh={19} color={p.dim}>
              {sellable ? unavailable : `${unavailable} These are the list prices.`}
            </Txt>
          ) : null}
          {plans.isError ? <LoadError message={unavailable!} onRetry={() => plans.refetch()} /> : null}
        </View>
      )}

      <View style={{ paddingHorizontal: 22, gap: 12 }}>
        {PLUS_ADDS.map(([label, included]) => (
          <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                backgroundColor: included ? p.ink : p.soft,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Icon name={included ? 'check' : 'minus'} size={14} color={included ? p.onInk : p.dim} stroke={2.4} />
            </View>
            <Txt size={14} lh={20} color={included ? p.text : p.dim} style={{ flex: 1 }}>
              {label}
            </Txt>
          </View>
        ))}
      </View>

      <View style={{ alignItems: 'center', gap: 4 }}>
        {chosen ? (
          <Pressable
            onPress={restorePlus.isPending ? undefined : () => restorePlus.mutate()}
            accessibilityRole="button"
            style={{ padding: 6 }}>
            <Txt role="bodySemi" size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
              {restorePlus.isPending ? 'Restoring…' : 'Restore a purchase'}
            </Txt>
          </Pressable>
        ) : null}
        <Pressable onPress={onClose} accessibilityRole="button" style={{ padding: 6 }}>
          <Txt role="bodySemi" size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
            Stay on the free plan
          </Txt>
        </Pressable>
      </View>
    </HeroScreen>
  );
}

/** Plus in force: when it renews or ends, and where to manage it. */
function OnPlus({ sub, onClose }: { sub: ApiSubscription; onClose: () => void }) {
  const p = usePalette();
  const plus = sub.plus!;
  const when = plus.expiresAt ? plusDay(plus.expiresAt) : null;
  const status = !when
    ? 'Plus doesn’t end.'
    : plus.periodType === 'trial'
      ? plus.willRenew
        ? `Your free trial runs to ${when}, then Plus renews.`
        : `Your free trial ends ${when}, and renewal is off, so nothing will be charged.`
      : plus.willRenew
        ? `Plus renews ${when}.`
        : `Plus ends ${when}. Renewal is off.`;

  return (
    <HeroScreen
      source={COVERS['night-desk']}
      heroHeight={290}
      backIcon="close"
      onBack={onClose}
      overlay={
        <View style={{ gap: 10 }}>
          <GlassPill>
            <Txt role="mono" size={10.5} tracking={1.2} color="#fff">
              {plus.sandbox ? 'PLUS · TEST PURCHASE' : 'PLUS'}
            </Txt>
          </GlassPill>
          <Txt role="display" size={30} lh={34} tracking={-1.1} color="#fff">
            You’re on Plus.
          </Txt>
        </View>
      }
      footer={<PrimaryButton label="Back to Home" onPress={onClose} />}>
      <View style={{ paddingHorizontal: 22, gap: 12 }}>
        <Txt size={15} lh={22} color={p.dim}>
          {`Every deadline, all your material. ${status}`}
        </Txt>
        {plus.billingIssue ? (
          <View style={{ borderRadius: Radius.md, backgroundColor: p.flareSoft, padding: 14 }}>
            <Txt size={13.5} lh={19} color={p.text}>
              {`The store couldn’t take the latest payment. Update your payment method in ${STORE} to keep Plus.`}
            </Txt>
          </View>
        ) : null}
        <Txt role="mono" size={10.5} tracking={1} color={p.dim}>
          {`${sub.limits.topics.used} TOPIC${sub.limits.topics.used === 1 ? '' : 'S'} · ${sub.limits.pages.used} PAGES · NO LIMITS`}
        </Txt>
        {plus.managementUrl ? (
          <Pressable onPress={() => Linking.openURL(plus.managementUrl!)} accessibilityRole="link" style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
            <Txt role="bodySemi" size={14} color={p.ink}>
              Manage or cancel Plus
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </HeroScreen>
  );
}

function PlanChoice({ row, on, onPress }: { row: PlanRow; on: boolean; onPress: (() => void) | undefined }) {
  const p = usePalette();

  const body = (
    <>
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          borderWidth: on ? 0 : 1.5,
          borderColor: p.line,
          backgroundColor: on ? '#fff' : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {on ? <Icon name="check" size={15} color={p.fold} stroke={2.4} /> : null}
      </View>

      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Txt role="display" size={16} tracking={-0.3} color={on ? '#fff' : p.text}>
            {row.name}
          </Txt>
          {row.save ? (
            <View
              style={{
                borderRadius: 999,
                paddingVertical: 4,
                paddingHorizontal: 9,
                backgroundColor: on ? 'rgba(255,255,255,0.20)' : p.soft,
              }}>
              <Txt role="mono" size={9.5} color={on ? '#fff' : p.ink}>
                {row.save}
              </Txt>
            </View>
          ) : null}
        </View>
        {row.note ? (
          <Txt role="mono" size={10.5} color={on ? 'rgba(255,255,255,0.85)' : p.dim}>
            {row.note}
          </Txt>
        ) : null}
      </View>

      <View style={{ alignItems: 'flex-end' }}>
        <Txt role="display" size={19} tracking={-0.6} color={on ? '#fff' : p.text}>
          {row.price}
        </Txt>
        <Txt role="mono" size={10} color={on ? 'rgba(255,255,255,0.85)' : p.dim}>
          {row.per}
        </Txt>
      </View>
    </>
  );

  const shape = {
    borderRadius: Radius.lg,
    paddingVertical: 16,
    paddingHorizontal: 18,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 14,
  };

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled: !onPress }}>
      {on ? (
        <InkPanel style={{ ...shape, ...Elevation.primary }}>{body}</InkPanel>
      ) : (
        <View style={{ ...shape, backgroundColor: p.card, borderWidth: 1, borderColor: p.line }}>{body}</View>
      )}
    </Pressable>
  );
}

const NAMES: Partial<Record<PACKAGE_TYPE, string>> = {
  [PACKAGE_TYPE.MONTHLY]: 'Monthly',
  [PACKAGE_TYPE.TWO_MONTH]: 'Every 2 months',
  [PACKAGE_TYPE.THREE_MONTH]: 'Every 3 months',
  [PACKAGE_TYPE.SIX_MONTH]: 'Every 6 months',
  [PACKAGE_TYPE.ANNUAL]: 'Yearly',
};

/** A store plan as a row: its price from the store, never from the app (prices differ by country and store). */
function rowFor(pkg: PurchasesPackage, all: PurchasesPackage[]): PlanRow {
  const { product } = pkg;
  const monthly = all.find((x) => x.packageType === PACKAGE_TYPE.MONTHLY)?.product.price;
  const perMonth = product.pricePerMonth;
  const saving = monthly && perMonth && pkg.packageType !== PACKAGE_TYPE.MONTHLY ? Math.round((1 - perMonth / monthly) * 100) : 0;
  const trial = freeTrialDays(pkg);
  return {
    id: pkg.identifier,
    // A custom package (the 4-month term) is named in the store.
    name: NAMES[pkg.packageType] ?? (product.title || 'Plus'),
    price: product.priceString,
    per: perPeriod(product.subscriptionPeriod),
    note: [trial ? `${trial} days free` : '', perMonth && pkg.packageType !== PACKAGE_TYPE.MONTHLY ? `${product.pricePerMonthString} a month` : '']
      .filter(Boolean)
      .join(' · '),
    save: saving >= 5 ? `Save ${saving}%` : '',
  };
}

/** The plan picked to start with: the design's "per term" middle option where there is one. */
function defaultPlan(all: PurchasesPackage[]): PurchasesPackage | undefined {
  return all.length >= 3 ? all[1] : all[0];
}
