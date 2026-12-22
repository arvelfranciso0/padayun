import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';

import {
  Avatar,
  Card,
  CoverCard,
  EmptyState,
  GlassPill,
  Icon,
  LoadError,
  Loading,
  Meter,
  PageScreen,
  PillTabs,
  SearchBar,
  SectionHead,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { EMPTY_STATES } from '@/data/fixtures';
import { COVERS } from '@/data/images';
import { SESSION_LABEL, sessionTitle, usePlan } from '@/data/plans';
import { useProfile } from '@/data/profile';
import { useTonight } from '@/data/tonight';
import { filesLabel, KIND_LABEL, TOPIC_KINDS, type TopicView, useTopics, viewTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { longDay, shortDay, today } from '@/lib/calendar-date';

const FILTERS = ['All', ...TOPIC_KINDS.map((k) => KIND_LABEL[k])] as const;
type Filter = (typeof FILTERS)[number];

/**
 * Home: calm, overdue and empty are one screen, all from data. With no topics
 * it is the zero state. Overdue arrives with missed nights (milestone 9).
 */
export default function Home() {
  const p = usePalette();
  const profile = useProfile();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<Filter>('All');
  const topicsQuery = useTopics();

  const now = today();
  const all = useMemo(() => (topicsQuery.data ?? []).map((t) => viewTopic(t, now)), [topicsQuery.data, now]);
  const shown = filter === 'All' ? all : all.filter((t) => t.kindLabel === filter);
  // The API sends soonest first; the first still ahead is what tonight works toward.
  const soonest = all.find((t) => t.days >= 0);
  const cardWidth = width - 64;

  if (topicsQuery.isSuccess && all.length === 0) {
    return (
      <PageScreen tabInset scroll={false} contentStyle={{ justifyContent: 'center' }}>
        <EmptyState {...EMPTY_STATES.topics} onPress={() => router.push('/create')} />
      </PageScreen>
    );
  }

  return (
    <PageScreen tabInset contentStyle={{ paddingTop: 8 }}>
      <View
        style={{
          paddingHorizontal: 22,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Txt role="display" size={27} tracking={-0.9}>
            {`Hello, ${profile.preferredName}`}
          </Txt>
          <Txt size={13.5} color={p.dim}>
            {soonest ? `${longDay(now)} · ${soonest.daysLabel} to ${soonest.title}` : longDay(now)}
          </Txt>
        </View>
        <Pressable onPress={() => router.push('/account')} accessibilityLabel="Account">
          <Avatar name={profile.name} photo={profile.photo} size={48} ring={2} />
        </Pressable>
      </View>

      <SearchBar placeholder="Search topics and concepts" onPress={() => router.push('/topics')} />

      <View style={{ gap: 14 }}>
        <SectionHead title="Your deadlines" link="See all" onLink={() => router.push('/topics')} />

        {topicsQuery.isPending ? (
          <Loading label="Loading your topics" />
        ) : topicsQuery.isError ? (
          <LoadError message={errorMessage(topicsQuery.error)} onRetry={() => topicsQuery.refetch()} />
        ) : (
          <>
            <PillTabs items={FILTERS} value={filter} onChange={setFilter} />
            {shown.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                decelerationRate="fast"
                snapToInterval={cardWidth + 12}
                snapToAlignment="start"
                contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingTop: 4, paddingBottom: 8 }}>
                {shown.map((t) => (
                  <View key={t.id} style={{ width: cardWidth }}>
                    <TopicCover topic={t} />
                  </View>
                ))}
              </ScrollView>
            ) : (
              <Pressable
                onPress={() => router.push('/create')}
                style={{
                  marginHorizontal: 20,
                  height: 160,
                  borderRadius: Radius.xxl,
                  borderWidth: 1,
                  borderStyle: 'dashed',
                  borderColor: p.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                }}>
                <Icon name="plus" color={p.ink} />
                <Txt size={14} color={p.dim}>
                  {`No ${filter.toLowerCase()} yet. Add one.`}
                </Txt>
              </Pressable>
            )}
          </>
        )}
      </View>

      {soonest ? (
        <View style={{ gap: 14 }}>
          <SectionHead title="Tonight" />
          {soonest.stage === 'planned' ? <TonightCard topic={soonest} /> : <NoPlanYet topic={soonest} />}
        </View>
      ) : null}
    </PageScreen>
  );
}

function TopicCover({ topic }: { topic: TopicView }) {
  return (
    <CoverCard
      source={COVERS[topic.cover]}
      kicker={`${topic.kindLabel} · ${topic.minutesPerNight} min a night`}
      title={topic.title}
      cta={
        topic.stage === 'planned'
          ? 'See plan'
          : topic.stage === 'analysed'
            ? 'See what we found'
            : topic.stage === 'analysing'
              ? 'See progress'
              : topic.stage === 'uploaded'
                ? 'See your files'
                : 'Add materials'
      }
      onPress={() => router.push({ pathname: '/topic/[id]', params: { id: topic.id } })}
      badge={
        <GlassPill tone={topic.urgent ? 'flare' : 'glass'}>
          <Icon name="clock" size={13} color="#fff" />
          <Txt role="mono" size={11} color="#fff">
            {topic.daysLabel}
          </Txt>
        </GlassPill>
      }
      meta={
        <View style={{ gap: 8, paddingTop: 2 }}>
          <Txt role="mono" size={11} color="rgba(255,255,255,0.85)">
            {`${topic.when} · ${topic.note}`}
          </Txt>
          {topic.progress > 0 ? (
            <View style={{ width: '62%' }}>
              <Meter value={topic.progress} height={4} color="#fff" track="rgba(255,255,255,0.28)" />
            </View>
          ) : null}
        </View>
      }
    />
  );
}

/**
 * Tonight across every topic: what's left to do, carried nights included;
 * when nothing is due, when the soonest topic picks up again.
 */
function TonightCard({ topic }: { topic: TopicView }) {
  const p = usePalette();
  const plan = usePlan(topic.id);
  const { tonight } = useTonight();
  const now = today();
  const openPlan = () => router.push({ pathname: '/topic/[id]/plan', params: { id: topic.id } });

  if (plan.isError) return <LoadError message={errorMessage(plan.error)} onRetry={() => plan.refetch()} />;
  if (plan.data === undefined || tonight === undefined) return <Loading label="Loading tonight" />;
  if (plan.data === null) return <NoPlanYet topic={{ ...topic, stage: 'analysed' }} />;

  const due = [...tonight.missed, ...tonight.sessions];
  const todo = due.filter((s) => !s.completedOn);
  const minutes = todo.reduce((sum, s) => sum + s.minutes, 0);
  const next = plan.data.sessions.find((s) => s.on > now);
  const nextMinutes = next ? plan.data.sessions.filter((s) => s.on === next.on).reduce((sum, s) => sum + s.minutes, 0) : 0;

  return (
    <Card style={{ marginHorizontal: 20, borderRadius: Radius.lg, padding: 18, flexDirection: 'row', gap: 14 }}>
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: p.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name="moon" color={p.ink} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Txt role="display" size={16}>
          {todo.length ? `${minutes} min tonight` : due.length ? 'Done for tonight' : 'Nothing planned tonight'}
        </Txt>
        {todo.length ? (
          todo.map((s) => (
            <Txt key={s.id} size={13.5} lh={20} color={s.on < now ? p.flare : p.dim} numberOfLines={1}>
              {`${s.on < now ? `Missed ${shortDay(s.on)} · ` : ''}${SESSION_LABEL[s.type]} · ${sessionTitle(s)} · ${s.minutes} min`}
            </Txt>
          ))
        ) : (
          <Txt size={13.5} lh={20} color={p.dim}>
            {next
              ? `${topic.title} picks up ${shortDay(next.on)}, ${nextMinutes} minutes.`
              : `Every planned night for ${topic.title} is behind you.`}
          </Txt>
        )}
        <Pressable
          onPress={todo.length ? () => router.push('/tonight') : openPlan}
          hitSlop={6}
          accessibilityRole="link"
          style={{ alignSelf: 'flex-start', paddingTop: 4 }}>
          <Txt role="bodySemi" size={13.5} color={p.ink}>
            {todo.length ? 'Start tonight' : 'See the plan'}
          </Txt>
        </Pressable>
      </View>
    </Card>
  );
}

/** Tonight before any plan exists: no sessions to invent, so say what builds them. */
function NoPlanYet({ topic }: { topic: TopicView }) {
  const p = usePalette();

  return (
    <Card style={{ marginHorizontal: 20, borderRadius: Radius.lg, padding: 18, flexDirection: 'row', gap: 14 }}>
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          backgroundColor: p.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name="moon" color={p.ink} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Txt role="display" size={16}>
          Nothing to study tonight yet
        </Txt>
        <Txt size={13.5} lh={20} color={p.dim}>
          {topic.stage === 'analysed'
            ? `Plans are built from your own material. ${topic.title}’s files are analysed: keep the sections you’ll be tested on, and build the plan.`
            : topic.stage === 'analysing'
              ? `Plans are built from your own material. ${topic.title}’s files are being read now.`
              : topic.stage === 'uploaded'
                ? `Plans are built from your own material. ${topic.title} has ${filesLabel(topic.materialCount)} waiting; analyse them and the plan is built from what we find.`
                : `Plans are built from your own material. Add a handout or your notes to ${topic.title} and the first night appears here.`}
        </Txt>
        <Pressable
          onPress={() =>
            topic.stage === 'analysed'
              ? router.push({ pathname: '/topic/[id]/analysis', params: { id: topic.id } })
              : router.push({ pathname: '/topic/[id]/materials', params: { id: topic.id } })
          }
          hitSlop={6}
          accessibilityRole="link"
          style={{ alignSelf: 'flex-start', paddingTop: 4 }}>
          <Txt role="bodySemi" size={13.5} color={p.ink}>
            {topic.stage === 'analysed' ? 'See what we found' : topic.stage === 'no-materials' ? 'Add materials' : 'See your files'}
          </Txt>
        </Pressable>
      </View>
    </Card>
  );
}
