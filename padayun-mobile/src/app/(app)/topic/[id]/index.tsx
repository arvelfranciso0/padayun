import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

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
  Thumb,
  Txt,
  type RunwayDay,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { CONCEPT_LIST, SECTIONS, SESSIONS_CALM, WEAK_AREAS, type ConceptState } from '@/data/fixtures';
import { COVERS, artForSection } from '@/data/images';
import { filesLabel, type TopicView, useTopic, viewTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { ApiError, errorMessage } from '@/lib/api';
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

  return <TopicScreen topic={viewTopic(query.data)} />;
}

/** Gone, or never this user's: the API answers both with 404, and retrying can't change it. */
function isNotFound(error: unknown) {
  return error instanceof ApiError && error.status === 404;
}

function TopicScreen({ topic }: { topic: TopicView }) {
  // The planned body is still the design's sample (fixtures) until the
  // scheduler builds real plans (milestone 7); no real topic reaches it yet.
  const hasPlan = topic.stage === 'planned';

  const footer = hasPlan ? (
    <PrimaryButton
      label="See the full plan"
      onPress={() => router.push({ pathname: '/topic/[id]/plan', params: { id: topic.id } })}
    />
  ) : topic.stage === 'planned' ? (
    <PrimaryButton label="Open tonight" onPress={() => router.push('/tonight')} />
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
      {hasPlan ? <PlannedBody id={topic.id} /> : <StageNote topic={topic} />}
    </HeroScreen>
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

/** Everything a topic with a built plan shows: runway, tonight, weak areas, sections. */
function PlannedBody({ id }: { id: string }) {
  const p = usePalette();

  const conceptState = new Map(CONCEPT_LIST);
  const stateLabel: Record<ConceptState, { text: string; color: string }> = {
    done: { text: 'Learned', color: p.ink },
    now: { text: 'Tonight', color: p.ink },
    weak: { text: 'Shaky', color: p.flare },
    todo: { text: 'To go', color: p.dim },
  };

  return (
    <>
      <InkPanel style={{ marginHorizontal: 20, padding: 20, paddingBottom: 14, gap: 16, overflow: 'hidden' }}>
        <PanelGlow style={{ right: -40, top: -60, width: 180, height: 180 }} />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <View style={{ gap: 4 }}>
            <Txt role="display" size={17} color="#fff">
              Runway
            </Txt>
            <Txt size={13} color="rgba(255,255,255,0.85)">
              3 of 8 systems learned · 38%
            </Txt>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Txt role="displayBold" size={44} lh={46} tracking={-1.8} color="#fff">
              12
            </Txt>
            <Txt role="mono" size={9.5} tracking={1.8} color="rgba(255,255,255,0.85)">
              DAYS LEFT
            </Txt>
          </View>
        </View>
        <RunwayBar days={RUNWAY} />
      </InkPanel>

      <View style={{ gap: 14 }}>
        <SectionHead title="Up next" link="See plan" onLink={() => router.push({ pathname: '/topic/[id]/plan', params: { id } })} />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingHorizontal: 20, paddingBottom: 8 }}>
          {SESSIONS_CALM.map((s) => (
            <SessionCard
              key={s.n}
              session={s}
              onPress={() => router.push({ pathname: '/session/[id]', params: { id: String(s.n) } })}
            />
          ))}
        </ScrollView>
      </View>

      <View style={{ gap: 10 }}>
        <SectionHead title="Weak areas" meta={`${WEAK_AREAS.length} to drill`} metaColor={p.flare} />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {WEAK_AREAS.map((w) => (
            <View
              key={w.name}
              style={{
                borderRadius: Radius.sm,
                paddingVertical: 14,
                paddingHorizontal: 16,
                backgroundColor: p.flareSoft,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
              }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt role="bodySemi" size={14.5}>
                  {w.name}
                </Txt>
                <Txt size={12.5} color={p.dim}>
                  {w.note}
                </Txt>
              </View>
              <Txt role="mono" size={11.5} color={p.flare}>
                {w.v}
              </Txt>
            </View>
          ))}
        </View>
      </View>

      <View style={{ gap: 10 }}>
        <SectionHead
          title="Sections"
          link="Materials"
          onLink={() => router.push({ pathname: '/topic/[id]/materials', params: { id } })}
        />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {SECTIONS.map(([name, concepts, est]) => {
            const st = conceptState.get(name) ?? 'todo';
            const label = stateLabel[st];

            return (
              <View
                key={name}
                style={{
                  borderRadius: Radius.sm,
                  backgroundColor: st === 'now' ? p.soft : p.card,
                  borderWidth: st === 'now' ? 0 : 1,
                  borderColor: p.line,
                  padding: 8,
                  paddingRight: 16,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                }}>
                <Thumb source={artForSection(name)} width={58} height={48} radius={12} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt role="bodySemi" size={14.5}>
                    {name}
                  </Txt>
                  <Txt role="mono" size={10.5} color={p.dim}>
                    {`${concepts} concepts · ${est}`}
                  </Txt>
                </View>
                <Txt role="mono" size={10.5} color={label.color}>
                  {label.text}
                </Txt>
              </View>
            );
          })}
        </View>
      </View>
    </>
  );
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
            title: `${Math.round(topic.progress * 100)}% learned`,
            body: `${topic.note}. Tonight's sessions for this topic are on the Tonight tab.`,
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

/** Fourteen nights plus the deadline. Bar height is minutes; 70 is the tallest. */
const RUNWAY: RunwayDay[] = [
  { label: 'S', min: 35, done: true },
  { label: 'S', min: 0, off: true },
  { label: 'M', min: 40, done: true },
  { label: 'T', min: 40, today: true },
  ...['W', 'T', 'F', 'S', 'S', 'M', 'T', 'W', 'T', 'F'].map((label, i) => ({
    label,
    min: [44, 40, 40, 30, 0, 46, 40, 40, 52, 34][i],
  })),
  { label: 'S', min: 70, deadline: true },
];
