import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, View } from 'react-native';

import {
  Header,
  HeroScreen,
  Icon,
  IconButton,
  InkPanel,
  LoadError,
  Loading,
  PageScreen,
  PanelGlow,
  PrimaryButton,
  RunwayBar,
  SectionHead,
  SessionCard,
  StatTile,
  Thumb,
  Txt,
  type RunwayDay,
  WontFitNote,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { LEVEL_LABEL, useWeakAreas } from '@/data/adapt';
import { hoursMinutes } from '@/data/analysis';
import { COVERS, artForSection } from '@/data/images';
import { type ApiPlan, partLabel, type PlanNight, planNights, SESSION_LABEL, sessionTitle, usePlan } from '@/data/plans';
import { filesLabel, type TopicView, useDeleteTopic, useTopic, viewTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { ApiError, errorMessage } from '@/lib/api';
import { type CalendarDate, shortDay, today, weekday } from '@/lib/calendar-date';
import { goBack } from '@/lib/navigation';

export default function TopicDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useTopic(id);

  if (!query.data) {
    return (
      <PageScreen header={<Header title="Topic" onBack={() => goBack('/')} />}>
        {query.isError ? (
          <LoadError
            message={errorMessage(query.error)}
            onRetry={() => query.refetch()}
            action={isNotFound(query.error) ? { label: 'See your topics', onPress: () => router.replace('/topics') } : undefined}
          />
        ) : (
          <Loading label="Loading the topic" />
        )}
      </PageScreen>
    );
  }

  return <TopicScreen topic={viewTopic(query.data)} deadline={query.data.deadline} />;
}

/** Gone, or never this user's: the API answers both with 404, and retrying can't change it. */
function isNotFound(error: unknown) {
  return error instanceof ApiError && error.status === 404;
}

function TopicScreen({ topic, deadline }: { topic: TopicView; deadline: CalendarDate }) {
  const hasPlan = topic.stage === 'planned';

  const footer = hasPlan ? (
    <PrimaryButton
      label="See the full plan"
      onPress={() => router.push({ pathname: '/topic/[id]/plan', params: { id: topic.id } })}
    />
  ) : (
    <PrimaryButton
      label={
        topic.stage === 'analysed'
          ? 'See what we found'
          : topic.stage === 'analysing'
            ? 'See what is being read'
            : topic.stage === 'uploaded'
              ? 'Analyse your files'
              : 'Add materials'
      }
      onPress={() =>
        topic.stage === 'analysed'
          ? router.push({ pathname: '/topic/[id]/analysis', params: { id: topic.id } })
          : router.push({ pathname: '/topic/[id]/materials', params: { id: topic.id } })
      }
    />
  );

  return (
    <HeroScreen
      source={COVERS[topic.cover]}
      heroHeight={300}
      onBack={() => goBack('/')}
      right={
        <IconButton name="calendar" onPress={() => router.push('/calendar')} accessibilityLabel="Calendar" />
      }
      footer={footer}>
      <TopicIntro topic={topic} />
      {hasPlan ? <PlannedBody topic={topic} deadline={deadline} /> : <StageNote topic={topic} />}
      <DeleteTopic topic={topic} />
    </HeroScreen>
  );
}

/**
 * Deleting the topic, last and quiet. It takes the plan, the files on
 * Padayon and their copies on this device (§6, §8d), and on Free it frees
 * the one topic for the next deadline.
 */
function DeleteTopic({ topic }: { topic: TopicView }) {
  const p = usePalette();
  const remove = useDeleteTopic();

  const confirm = () => {
    const title = `Delete ${topic.title}?`;
    const body =
      `This deletes its plan and ratings, its files on Padayon and any copies ${Platform.OS === 'web' ? 'in this browser tab' : 'on this phone'}. It can’t be undone.`;
    const go = () => remove.mutate(topic.id, { onSuccess: () => router.replace('/topics') });
    // React Native's Alert does nothing in a browser.
    if (Platform.OS === 'web') {
      if (window.confirm(`${title}\n\n${body}`)) go();
      return;
    }
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: go },
    ]);
  };

  return (
    <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 22, paddingBottom: 8 }}>
      <Pressable
        onPress={remove.isPending ? undefined : confirm}
        accessibilityRole="button"
        hitSlop={6}
        style={({ pressed }) => ({ padding: 6, opacity: pressed ? 0.7 : 1 })}>
        <Txt role="bodySemi" size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
          {remove.isPending ? 'Deleting…' : 'Delete this topic'}
        </Txt>
      </Pressable>
      {remove.isError ? (
        <Txt size={13} lh={18} color={p.flare} style={{ textAlign: 'center' }}>
          {errorMessage(remove.error)}
        </Txt>
      ) : null}
    </View>
  );
}

function TopicIntro({ topic }: { topic: TopicView }) {
  const p = usePalette();
  const [more, setMore] = useState(false);
  const urgent = topic.urgent;

  return (
    <View style={{ paddingHorizontal: 22, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <Txt role="display" size={27} lh={31} tracking={-0.9} style={{ flex: 1 }}>
          {topic.title}
        </Txt>
        <View
          style={{
            marginTop: 3,
            borderRadius: Radius.pill,
            borderWidth: 1,
            borderColor: p.line,
            backgroundColor: p.card,
            paddingVertical: 6,
            paddingHorizontal: 11,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
          }}>
          <Icon name="clock" size={14} color={urgent ? p.flare : p.dim} />
          <Txt role="mono" size={11.5} color={urgent ? p.flare : p.text}>
            {topic.daysLabel}
          </Txt>
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: p.soft, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.ink }} />
          </View>
          <Txt role="bodyMedium" size={14} numberOfLines={1}>
            {`${topic.kindLabel} · ${topic.minutesPerNight} min a night`}
          </Txt>
        </View>
        <Txt role="mono" size={11.5} color={urgent ? p.flare : p.dim}>
          {topic.when}
        </Txt>
      </View>

      <View style={{ gap: 6 }}>
        <Txt size={14.5} lh={22} color={p.dim} numberOfLines={more ? undefined : 2}>
          {topic.blurb}
        </Txt>
        <Pressable onPress={() => setMore((m) => !m)} hitSlop={6} style={{ alignSelf: 'flex-start' }}>
          <Txt role="bodySemi" size={13.5} style={{ textDecorationLine: 'underline' }}>
            {more ? 'Show less' : 'Read more'}
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}

/** Everything a topic with a built plan shows: the runway, the next night's sessions, and the sections. */
function PlannedBody({ topic, deadline }: { topic: TopicView; deadline: CalendarDate }) {
  const p = usePalette();
  const plan = usePlan(topic.id);
  const id = topic.id;
  const openPlan = () => router.push({ pathname: '/topic/[id]/plan', params: { id } });

  if (plan.isError) return <LoadError message={errorMessage(plan.error)} onRetry={() => plan.refetch()} />;
  if (plan.data === undefined) return <Loading label="Loading the plan" />;
  // Gone since the topic was read (deleted with its files on another device): say where things stand instead.
  if (plan.data === null) return <StageNote topic={topic} />;

  const now = today();
  const nights = planNights(plan.data, deadline);
  const ahead = nights.filter((n) => n.date >= now && n.kind === 'study');
  const left = ahead.reduce((sum, n) => sum + n.minutes, 0);
  const next = ahead[0];
  const sections = sectionsOf(plan.data);

  return (
    <>
      <InkPanel style={{ marginHorizontal: 20, padding: 20, paddingBottom: 14, gap: 16, overflow: 'hidden' }}>
        <PanelGlow style={{ right: -40, top: -60, width: 180, height: 180 }} />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <View style={{ gap: 4, flex: 1 }}>
            <Txt role="display" size={17} color="#fff">
              Runway
            </Txt>
            <Txt size={13} color="rgba(255,255,255,0.85)">
              {ahead.length ? `${hoursMinutes(left)} over ${ahead.length === 1 ? '1 night' : `${ahead.length} nights`}` : 'Every planned night is done'}
            </Txt>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Txt role="displayBold" size={44} lh={46} tracking={-1.8} color="#fff">
              {String(Math.max(topic.days, 0))}
            </Txt>
            <Txt role="mono" size={9.5} tracking={1.8} color="rgba(255,255,255,0.85)">
              {topic.days === 1 ? 'DAY LEFT' : 'DAYS LEFT'}
            </Txt>
          </View>
        </View>
        <RunwayBar days={runway(nights, now, deadline)} />
      </InkPanel>

      {plan.data.stale ? (
        <Pressable onPress={openPlan} accessibilityRole="link" style={{ marginHorizontal: 22 }}>
          <Txt size={13} lh={19} color={p.dim}>
            Your settings have changed since this plan was built.{' '}
            <Txt role="bodySemi" size={13} color={p.ink}>
              Rebuild it
            </Txt>
          </Txt>
        </Pressable>
      ) : null}
      {!plan.data.stale && plan.data.shortBy > 0 ? (
        <WontFitNote
          short={hoursMinutes(plan.data.shortBy)}
          onPress={() => router.push({ pathname: '/wont-fit', params: { topic: id } })}
        />
      ) : null}

      {next ? (
        <View style={{ gap: 14 }}>
          <SectionHead title={next.date === now ? 'Tonight' : `Next · ${shortDay(next.date)}`} link="See plan" onLink={openPlan} />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 12, paddingHorizontal: 20, paddingBottom: 8 }}>
            {next.sessions.map((s, i) => (
              <SessionCard
                key={s.id}
                source={artForSection(s.section.title)}
                session={{
                  n: i + 1,
                  type: SESSION_LABEL[s.type],
                  title: sessionTitle(s),
                  min: `${s.minutes} min`,
                  src: [s.section.fileName, partLabel(s)].filter(Boolean).join(' · '),
                  art: 'nervous',
                }}
                onPress={
                  next.date === now
                    ? () => router.push({ pathname: '/session/[id]', params: { id: s.id } })
                    : openPlan
                }
              />
            ))}
          </ScrollView>
        </View>
      ) : null}

      <WeakAreas topicId={id} />

      <View style={{ gap: 10 }}>
        <SectionHead title="Sections" link="Materials" onLink={() => router.push({ pathname: '/topic/[id]/materials', params: { id } })} />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {sections.map((section) => {
            const tonight = section.starts === now;
            return (
              <View
                key={section.id}
                style={{
                  borderRadius: Radius.sm,
                  backgroundColor: tonight ? p.soft : p.card,
                  borderWidth: tonight ? 0 : 1,
                  borderColor: p.line,
                  padding: 8,
                  paddingRight: 16,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                }}>
                <Thumb source={artForSection(section.title)} width={58} height={48} radius={12} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt role="bodySemi" size={14.5} numberOfLines={2}>
                    {section.title}
                  </Txt>
                  <Txt role="mono" size={10.5} color={p.dim}>
                    {`${section.minutes} min with review`}
                  </Txt>
                </View>
                <Txt role="mono" size={10.5} color={tonight ? p.ink : p.dim}>
                  {tonight ? 'Tonight' : section.starts < now ? `From ${shortDay(section.starts)}` : `Starts ${shortDay(section.starts)}`}
                </Txt>
              </View>
            );
          })}
        </View>
      </View>
    </>
  );
}

/** Each planned section once, in reading order: its minutes, review included, and its first night. */
function sectionsOf(plan: ApiPlan) {
  const byId = new Map<string, { id: string; title: string; minutes: number; starts: CalendarDate }>();
  for (const s of plan.sessions) {
    const entry = byId.get(s.section.id) ?? { id: s.section.id, title: s.section.title, minutes: 0, starts: s.on };
    entry.minutes += s.minutes;
    byId.set(s.section.id, entry);
  }
  return [...byId.values()];
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/**
 * Fourteen days of the plan around today (three behind it, where there
 * are), and the deadline when it falls inside them. Bar height is minutes.
 */
function runway(nights: PlanNight[], now: CalendarDate, deadline: CalendarDate): RunwayDay[] {
  const todayAt = nights.findIndex((n) => n.date >= now);
  const from = Math.max(0, (todayAt === -1 ? nights.length : todayAt) - 3);
  const shown = nights.slice(from, from + 14);
  const days: RunwayDay[] = shown.map((n) => ({
    label: DAY_LETTERS[weekday(n.date)]!,
    min: n.minutes,
    today: n.date === now,
    off: n.kind === 'rest',
  }));
  if (from + 14 >= nights.length) days.push({ label: DAY_LETTERS[weekday(deadline)]!, min: 70, deadline: true });
  return days;
}

/** A topic without a plan says where it is, plainly, instead of showing an empty schedule. */
function StageNote({ topic }: { topic: TopicView }) {
  const p = usePalette();

  const copy =
    topic.stage === 'analysed'
      ? {
          title: `${filesLabel(topic.analysedCount)} analysed`,
          body: 'See the sections we found and drop anything that won’t be on the exam. Plans open in the next update.',
          icon: 'file' as const,
        }
      : topic.stage === 'analysing'
      ? {
          title: 'Your files are being read',
          body: `${filesLabel(topic.analysingCount)} still being mapped into sections and concepts. You can leave this screen; it keeps going.`,
          icon: 'file' as const,
        }
      : topic.stage === 'uploaded'
        ? {
            title: `${filesLabel(topic.materialCount)} uploaded`,
            body: `${topic.materialCount === 1 ? 'It’s kept for this topic and hasn’t' : 'They’re kept for this topic and haven’t'} been analysed. Nothing is analysed until you ask.`,
            icon: 'file' as const,
          }
      : topic.stage === 'no-materials'
        ? {
            title: 'No materials on this topic',
            body: 'Upload a handout, slides, or a photo of your notes. The plan is built from them, so it starts once your first file is in.',
            icon: 'book' as const,
          }
        : {
            // Planned, but the plan is gone since the topic was read: say so, and where to build it again.
            title: 'No plan right now',
            body: 'This topic’s plan isn’t there any more. Build it again from What we found.',
            icon: 'moon' as const,
          };

  return (
    <View
      style={{
        marginHorizontal: 20,
        borderRadius: Radius.lg,
        backgroundColor: p.card,
        padding: 18,
        flexDirection: 'row',
        gap: 14,
      }}>
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: p.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name={copy.icon} color={p.ink} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Txt role="display" size={16}>
          {copy.title}
        </Txt>
        <Txt size={13.5} lh={20} color={p.dim}>
          {copy.body}
        </Txt>
      </View>
    </View>
  );
}

/** How many weak areas to name before counting the rest. */
const WEAK_SHOWN = 6;

/**
 * What the student last rated Lost me or Shaky, the worst first (§2, weak
 * area). Shown only once there's something: a topic nobody has rated yet
 * has no weak areas, and saying so adds nothing.
 */
function WeakAreas({ topicId }: { topicId: string }) {
  const p = usePalette();
  const weak = useWeakAreas(topicId);
  const rows = weak.data ?? [];
  if (!rows.length) return null;

  const lost = rows.filter((w) => w.confidence === 'lost_me').length;
  const shaky = rows.length - lost;

  return (
    <View style={{ gap: 10 }}>
      <SectionHead title="Weak areas" meta={rows.length === 1 ? '1 concept' : `${rows.length} concepts`} />
      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile value={String(lost)} label="Lost me: relearned next" />
        <StatTile value={String(shaky)} label="Shaky: extra practice" />
      </View>
      <View style={{ paddingHorizontal: 20, gap: 8 }}>
        {rows.slice(0, WEAK_SHOWN).map((w) => (
          <View
            key={w.concept.id}
            style={{ borderRadius: Radius.sm, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, paddingVertical: 12, paddingHorizontal: 16, gap: 2 }}>
            <Txt role="bodySemi" size={14.5} numberOfLines={2}>
              {w.concept.name}
            </Txt>
            <Txt role="mono" size={10.5} color={p.dim} numberOfLines={1}>
              {`${LEVEL_LABEL[w.confidence]} · ${w.section.title} · ${shortDay(w.ratedOn)}`}
            </Txt>
          </View>
        ))}
        {rows.length > WEAK_SHOWN ? (
          <Txt size={13} color={p.dim} style={{ paddingHorizontal: 2 }}>
            {`and ${rows.length - WEAK_SHOWN} more`}
          </Txt>
        ) : null}
      </View>
    </View>
  );
}
