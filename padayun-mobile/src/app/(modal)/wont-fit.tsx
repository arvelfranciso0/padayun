import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Card, EmptyState, Header, InkPanel, LoadError, Loading, PageScreen, PrimaryButton, SelectableCard, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { type ApiOptions, usePlanOptions, useResolvePlan } from '@/data/adapt';
import { hoursMinutes } from '@/data/analysis';
import { useTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { shortDay } from '@/lib/calendar-date';

const nightsWord = (n: number) => (n === 1 ? '1 night' : `${n} nights`);

/** "Neurons", "Neurons and Synapses", "Neurons, Synapses and Reflexes". Titles come from the student's files: text only. */
function listOf(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * Won't fit (§2): the plan admits it no longer fits, and offers exactly two
 * ways out, each with its cost and its risk. Both come from the server,
 * worked out from the plan as it stands. Neither moves the deadline: that
 * is the whole point of the screen.
 */
export default function WontFit() {
  const { topic: topicId } = useLocalSearchParams<{ topic?: string }>();
  const topic = useTopic(topicId);
  const options = usePlanOptions(topicId);
  // Held here, not in the option list: the answer refreshes the options, which
  // then say the plan fits, and the list must still be here to go on to Adapted.
  const resolve = useResolvePlan(topicId ?? '');
  const close = () => router.replace('/');

  const name = topic.data?.name;
  const header = (
    <Header
      title="Won't fit"
      subtitle={topic.data ? `${name} · due ${shortDay(topic.data.deadline)}` : undefined}
      backIcon="close"
      onBack={close}
    />
  );

  if (!topicId || options.isError || !options.data) {
    return (
      <PageScreen header={header} scroll={false} contentStyle={{ justifyContent: 'center' }}>
        {!topicId ? (
          <EmptyState kicker="Won't fit" head="There’s no plan to look at here." body="Open a topic’s plan to see how it fits." cta="Home" onPress={close} />
        ) : options.isError ? (
          <LoadError message={errorMessage(options.error)} onRetry={() => void options.refetch()} />
        ) : (
          <Loading label="Working out the options" />
        )}
      </PageScreen>
    );
  }

  if (options.data.fits && resolve.isIdle) {
    return (
      <PageScreen header={header} scroll={false} contentStyle={{ justifyContent: 'center' }}>
        <EmptyState
          kicker="It fits"
          head="The plan fits again."
          body="Every night left has room for what’s on it. Nothing needs to change."
          cta="See the plan"
          onPress={() => router.replace({ pathname: '/topic/[id]/plan', params: { id: topicId } })}
        />
      </PageScreen>
    );
  }

  return <Choose options={options.data} resolve={resolve} header={header} examDate={topic.data?.kind === 'exam'} />;
}

function Choose({
  options: o,
  resolve,
  header,
  examDate,
}: {
  options: ApiOptions;
  resolve: ReturnType<typeof useResolvePlan>;
  header: React.ReactNode;
  examDate: boolean;
}) {
  const p = usePalette();
  // Sent, or answered and on the way to Adapted: one choice only.
  const busy = resolve.isPending || resolve.isSuccess;
  const [option, setOption] = useState<'raise' | 'cut' | null>(null);

  const cutTitles = o.cut?.sections.map((s) => s.title) ?? [];
  const cutCount = cutTitles.length;
  const risk = !o.cut
    ? ''
    : o.cut.weightUnknown
      ? `Your material didn’t say how much ${cutCount === 1 ? 'it counts' : 'they count'} for. Check before you cut.`
      : `${cutCount === 1 ? 'That was' : 'Those were'} ${o.cut.examWeight}% of the marks, by your material.`;

  const cards = [
    o.raise
      ? {
          key: 'raise' as const,
          title: `Add ${o.raise.minutesPerNight - o.minutesPerNight} min a night`,
          cost: `${o.raise.minutesPerNight} min`,
          body: `Every section stays in. ${nightsWord(o.nightsLeft)} at ${o.raise.minutesPerNight} minutes instead of ${o.minutesPerNight}.`,
          risk: o.raise.heaviest ? `Heaviest night: ${shortDay(o.raise.heaviest.on)}, ${o.raise.heaviest.minutes} min.` : '',
          tint: p.ink,
          pillBg: p.soft,
        }
      : {
          key: 'raise' as const,
          title: 'More minutes a night',
          cost: 'Not enough',
          body: `Even 120 minutes a night can’t hold it all in ${nightsWord(o.nightsLeft)}.`,
          risk: '',
          tint: p.dim,
          pillBg: p.line,
          unavailable: true,
        },
    o.cut
      ? {
          key: 'cut' as const,
          title: cutCount === 1 ? 'Cut one section' : `Cut ${cutCount} sections`,
          cost: `${o.minutesPerNight} min`,
          body: `Drop ${listOf(cutTitles)}: ${hoursMinutes(o.cut.minutesRecovered)} back. ${o.cut.weightUnknown ? 'Every other section stays in.' : 'The sections that carry the most marks stay in.'}`,
          risk,
          tint: p.flare,
          pillBg: p.flareSoft,
        }
      : {
          key: 'cut' as const,
          title: 'Fewer sections',
          cost: 'Not enough',
          body: 'No cut leaves a plan that fits and still has something to study.',
          risk: '',
          tint: p.dim,
          pillBg: p.line,
          unavailable: true,
        },
  ];

  const choose = () => {
    if (!option || busy) return;
    const choice = option === 'raise' ? { option: 'raise' as const } : { option: 'cut' as const, sectionIds: o.cut!.sections.map((s) => s.id) };
    resolve.mutate(choice, {
      // On along the chain: replace, so back can't come here and choose again.
      onSuccess: (adaptation) => router.replace({ pathname: '/adapted', params: { id: adaptation.id } }),
    });
  };

  const label =
    option === null
      ? 'Choose an option'
      : busy
        ? 'Updating your plan…'
        : option === 'raise'
          ? `Go to ${o.raise!.minutesPerNight} min a night`
          : cutCount === 1
            ? 'Drop the section'
            : `Drop the ${cutCount} sections`;

  return (
    <PageScreen
      header={header}
      footer={
        <>
          {resolve.isError ? (
            <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert" style={{ textAlign: 'center' }}>
              {errorMessage(resolve.error)}
            </Txt>
          ) : null}
          <PrimaryButton label={label} disabled={option === null || busy} tone={option === 'cut' ? 'flare' : 'ink'} onPress={choose} />
          <Txt size={12.5} color={p.dim} style={{ textAlign: 'center' }}>
            {`Neither option moves the ${examDate ? 'exam date' : 'deadline'}. Padayon lang.`}
          </Txt>
        </>
      }
      contentStyle={{ paddingHorizontal: 20, gap: 18 }}>
      <Txt role="display" size={28} lh={33} tracking={-1}>
        {`The plan no longer fits in ${nightsWord(o.nightsLeft)}`}
      </Txt>

      <Card style={{ borderRadius: Radius.lg, padding: 18, gap: 12 }}>
        <View
          style={{ flexDirection: 'row', height: 12, borderRadius: 999, overflow: 'hidden', backgroundColor: p.soft }}
          accessibilityLabel={`${hoursMinutes(o.capacity)} of room for ${hoursMinutes(o.needed)} of work`}>
          <InkPanel style={{ width: `${Math.min(100, (o.capacity / Math.max(1, o.needed)) * 100)}%`, borderRadius: 0 }} />
          <View style={{ flex: 1, backgroundColor: p.flare }} />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
          {[
            { v: nightsWord(o.nightsLeft), k: 'Left before the deadline', c: p.text },
            { v: hoursMinutes(o.capacity), k: `Room at ${o.minutesPerNight}/night`, c: p.ink },
            { v: `${hoursMinutes(o.shortBy)} short`, k: 'Work with nowhere to go', c: p.flare },
          ].map((g) => (
            <View key={g.k} style={{ gap: 2, flex: 1 }}>
              <Txt role="mono" size={13} color={g.c}>
                {g.v}
              </Txt>
              <Txt size={10.5} lh={14} color={p.dim}>
                {g.k}
              </Txt>
            </View>
          ))}
        </View>
      </Card>

      <View style={{ gap: 11 }} accessibilityRole="radiogroup">
        {cards.map((c) => {
          const on = option === c.key;
          const off = 'unavailable' in c;

          return (
            <SelectableCard
              key={c.key}
              selected={false}
              onPress={off ? undefined : () => setOption(c.key)}
              style={{
                borderRadius: Radius.xl,
                paddingVertical: 17,
                paddingHorizontal: 18,
                gap: 8,
                opacity: off ? 0.7 : 1,
                backgroundColor: on ? c.pillBg : p.card,
                borderColor: on ? c.tint : p.line,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <Txt role="display" size={17.5} tracking={-0.4} style={{ flex: 1 }}>
                  {c.title}
                </Txt>
                <View style={{ borderRadius: 999, backgroundColor: c.pillBg, paddingVertical: 5, paddingHorizontal: 11 }}>
                  <Txt role="mono" size={11} color={c.tint}>
                    {c.cost}
                  </Txt>
                </View>
              </View>

              <Txt size={13.5} lh={20} color={p.dim}>
                {c.body}
              </Txt>
              {c.risk ? (
                <Txt role="mono" size={10.5} color={c.tint}>
                  {c.risk}
                </Txt>
              ) : null}
            </SelectableCard>
          );
        })}
      </View>
    </PageScreen>
  );
}
