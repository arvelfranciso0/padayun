import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  Card,
  EmptyState,
  Header,
  Icon,
  LoadError,
  Loading,
  Meter,
  MinutesStepper,
  PageScreen,
  PrimaryButton,
  SectionHead,
  StatTile,
  Thumb,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import {
  type ApiSection,
  hoursMinutes,
  MINUTES_MAX,
  MINUTES_MIN,
  neededMinutes,
  suggestedMinutes,
  useAnalysis,
  useSetDropped,
} from '@/data/analysis';
import { artForSection } from '@/data/images';
import { useBuildPlan, usePlan } from '@/data/plans';
import { filesLabel, useTopic, useUpdateTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { studyNights, today } from '@/lib/calendar-date';
import { goBack } from '@/lib/navigation';

/** How long the stepper waits after the last tap before saving, so a run of taps is one change. */
const SAVE_AFTER_MS = 600;

/** The fewest minutes a night, in the stepper's steps, that fit the work into the nights left; undefined when even the most doesn't. */
function fitsAt(needed: number, nights: number): number | undefined {
  const minutes = Math.ceil(needed / nights / 5) * 5;
  return minutes <= MINUTES_MAX ? Math.max(minutes, MINUTES_MIN) : undefined;
}

/** "p. 12–14", "p. 3", or nothing when analysis couldn't place it. */
function pagesRef(s: Pick<ApiSection, 'pageStart' | 'pageEnd'>): string | undefined {
  if (s.pageStart === null) return undefined;
  return s.pageEnd === null || s.pageEnd === s.pageStart ? `p. ${s.pageStart}` : `p. ${s.pageStart}–${s.pageEnd}`;
}

/**
 * What we found: the sections analysis mapped from the student's own files,
 * each citing where it came from. Dropping a section takes it out of the
 * plan's work; the deadline doesn't move, so the minutes a night do (§2).
 */
export default function Analysis() {
  const p = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const topic = useTopic(id);
  const analysis = useAnalysis(id);
  const setDropped = useSetDropped(id);
  const update = useUpdateTopic(id);
  const plan = usePlan(id);
  const build = useBuildPlan(id);

  // The stepper answers at once; the topic is saved once the taps stop.
  const saved = topic.data?.minutesPerNight;
  const [minutes, setMinutes] = useState<number | undefined>(undefined);
  const shown = minutes ?? saved ?? 40;
  const { mutate: save } = update;
  useEffect(() => {
    if (minutes === undefined || minutes === saved) return;
    const timer = setTimeout(() => save({ minutesPerNight: minutes }), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [minutes, saved, save]);

  const back = () => goBack({ pathname: '/topic/[id]/materials', params: { id } });
  const summary = analysis.data?.summary;
  const subtitle = summary
    ? `${filesLabel(summary.analysed)} read · ${summary.pages} ${summary.pages === 1 ? 'page' : 'pages'}`
    : (topic.data?.name ?? '');
  const header = <Header title="What we found" subtitle={subtitle} onBack={back} />;

  if (analysis.isError || topic.isError) {
    return (
      <PageScreen header={header}>
        <LoadError
          message={errorMessage(analysis.error ?? topic.error)}
          onRetry={() => {
            void analysis.refetch();
            void topic.refetch();
          }}
        />
      </PageScreen>
    );
  }
  if (!analysis.data || !topic.data) {
    return (
      <PageScreen header={header}>
        <Loading label="Loading what we found" />
      </PageScreen>
    );
  }

  const { sections } = analysis.data;
  const t = topic.data;

  if (sections.length === 0) {
    const reading = analysis.data.summary.inProgress > 0;
    return (
      <PageScreen header={header}>
        <EmptyState
          kicker={reading ? 'Reading' : 'Nothing yet'}
          head={reading ? 'Still reading your files' : 'Nothing analysed yet'}
          body={
            reading
              ? 'Sections appear here as each file is mapped. You can leave; it keeps going.'
              : 'Analyse your uploaded files and the sections they cover appear here.'
          }
          cta="See your files"
          onPress={back}
        />
      </PageScreen>
    );
  }

  const needed = neededMinutes(sections);
  const nights = studyNights(today(), t.deadline, t.restWeekdays);
  const suggested = suggestedMinutes(needed, nights);
  const heaviest = Math.max(...sections.map((s) => s.estimatedMinutes));
  const kept = sections.filter((s) => !s.dropped).length;
  const capacity = nights * shown;
  const short = needed - capacity;

  const reading = analysis.data.summary.inProgress;
  const existing = plan.data;
  const unchanged = existing && !existing.stale && shown === saved;
  const finished = existing ? existing.sessions.filter((s) => s.completedOn).length : 0;
  const openPlan = () => router.push({ pathname: '/topic/[id]/plan', params: { id } });
  /** Saves minutes still waiting on the stepper's pause first, so the plan is built with what's on screen. */
  const buildPlan = async () => {
    try {
      if (shown !== saved) await update.mutateAsync({ minutesPerNight: shown });
      await build.mutateAsync();
      router.replace({ pathname: '/topic/[id]/plan', params: { id } });
    } catch {
      // The refusal is shown under the minutes; nothing else to do here.
    }
  };
  // The button says what's in the way, so a disabled one is never a mystery.
  const footer = build.isPending ? (
    <PrimaryButton label="Building your plan…" disabled />
  ) : reading > 0 ? (
    <PrimaryButton label={`Still reading ${filesLabel(reading)}`} disabled />
  ) : kept === 0 ? (
    <PrimaryButton label="Keep a section to plan" disabled />
  ) : nights === 0 ? (
    <PrimaryButton label="No nights left to plan" disabled />
  ) : short > 0 ? (
    <PrimaryButton label={`Won’t fit at ${shown} min a night`} disabled />
  ) : unchanged ? (
    <PrimaryButton label="See your plan" onPress={openPlan} />
  ) : (
    <PrimaryButton label={existing ? 'Rebuild my plan' : 'Build my plan'} onPress={() => void buildPlan()} />
  );

  return (
    <PageScreen header={header} footer={footer}>
      <Txt size={15} lh={22} color={p.dim} style={{ paddingHorizontal: 22 }}>
        Remove anything that won&apos;t be on the exam. The plan is built from what is left.
      </Txt>

      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile value={hoursMinutes(needed)} label="Work, incl. review" filled />
        <StatTile value={String(nights)} label={nights === 1 ? 'Night available' : 'Nights available'} />
        <StatTile value={suggested === undefined ? '—' : `${suggested} min`} label="Suggested a night" />
      </View>

      {analysis.data.summary.inProgress > 0 ? (
        <Txt size={13} lh={19} color={p.dim} style={{ paddingHorizontal: 22 }}>
          {`Still reading ${filesLabel(analysis.data.summary.inProgress)}. Their sections are added here when they’re mapped.`}
        </Txt>
      ) : null}

      <View style={{ gap: 12 }}>
        <SectionHead title="Sections" meta={`${kept} of ${sections.length} kept`} />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {sections.map((s) => (
            <SectionRow
              key={s.id}
              section={s}
              heaviest={heaviest}
              onToggle={() => setDropped.mutate({ id: s.id, dropped: !s.dropped })}
            />
          ))}
        </View>
        {setDropped.isError ? (
          <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert" style={{ paddingHorizontal: 22 }}>
            {errorMessage(setDropped.error)}
          </Txt>
        ) : null}
      </View>

      <View style={{ paddingHorizontal: 20, gap: 10 }}>
        <MinutesStepper
          variant="inline"
          title="Minutes a night"
          minutes={shown}
          onChange={setMinutes}
          note={suggested === undefined ? 'No study nights left before the deadline' : `${suggested} suggested, includes spaced review`}
        />
        {nights > 0 && short > 0 ? (
          // Honest, not alarming: the two ways out, with what each costs.
          <Txt size={13} lh={19} color={p.dim}>
            {fitsAt(needed, nights) === undefined
              ? `At ${shown} minutes a night this is ${hoursMinutes(short)} short, and even ${MINUTES_MAX} minutes a night wouldn’t be enough. Drop sections you won’t be tested on. The deadline stays put.`
              : `At ${shown} minutes a night this is ${hoursMinutes(short)} short. Raise it to ${fitsAt(needed, nights)} minutes, or drop sections you won’t be tested on. The deadline stays put.`}
          </Txt>
        ) : null}
        {existing?.stale && !build.isPending ? (
          <Txt size={13} lh={19} color={p.dim}>
            Your minutes, rest days or sections have changed since this plan was built. Rebuild it to plan with what&apos;s here now.
          </Txt>
        ) : null}
        {existing && !unchanged && finished > 0 && !build.isPending ? (
          // Until the feedback loop (milestone 9) knows what's been learned, a rebuild starts over: say so before it happens.
          <Txt size={13} lh={19} color={p.dim}>
            {`A rebuild plans every kept section again from tonight. The ${finished === 1 ? 'session' : `${finished} sessions`} you've finished won't carry over.`}
          </Txt>
        ) : null}
        {build.isError ? (
          <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert">
            {errorMessage(build.error)}
          </Txt>
        ) : null}
        {update.isError ? (
          <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert">
            {errorMessage(update.error)}
          </Txt>
        ) : null}
      </View>
    </PageScreen>
  );
}

/**
 * One section: its title as the file had it (plain text only, §6), the work
 * it needs, its concepts, and where in the file it is.
 */
function SectionRow({ section, heaviest, onToggle }: { section: ApiSection; heaviest: number; onToggle: () => void }) {
  const p = usePalette();
  const gone = section.dropped;
  const source = [section.fileName, pagesRef(section)].filter(Boolean).join(' · ');
  const concepts = section.conceptCount === 1 ? '1 concept' : `${section.conceptCount} concepts`;

  return (
    <Card
      style={{
        borderRadius: Radius.sm,
        padding: 8,
        paddingRight: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        opacity: gone ? 0.5 : 1,
      }}>
      <Thumb source={artForSection(section.title)} width={58} height={48} radius={12} />
      <View style={{ flex: 1, gap: 6 }}>
        <Txt role="bodySemi" size={14.5} numberOfLines={2} style={gone ? { textDecorationLine: 'line-through' } : undefined}>
          {section.title}
        </Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {/* Up to a third of the row, so the label beside the heaviest still fits on a phone. */}
          <View style={{ width: `${(section.estimatedMinutes / heaviest) * 32}%` }}>
            <Meter value={1} height={4} />
          </View>
          <Txt role="mono" size={10} color={p.dim}>
            {`${section.estimatedMinutes} min · ${concepts}`}
          </Txt>
        </View>
        {source ? (
          <Txt role="mono" size={10} lh={14} color={p.dim} numberOfLines={2}>
            {section.examWeight !== null ? `${source} · ${section.examWeight}% of the exam` : source}
          </Txt>
        ) : null}
      </View>

      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={gone ? `Restore ${section.title}` : `Remove ${section.title}`}
        hitSlop={6}
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          backgroundColor: gone ? p.soft : 'transparent',
          borderWidth: gone ? 0 : 1,
          borderColor: p.line,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name={gone ? 'plus' : 'close'} size={16} color={gone ? p.ink : p.dim} />
      </Pressable>
    </Card>
  );
}
