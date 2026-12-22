import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';

import {
  Avatar,
  CoverCard,
  EmptyState,
  GlassPill,
  Icon,
  Meter,
  PageScreen,
  PillTabs,
  SearchBar,
  SectionHead,
  SessionCard,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { EMPTY_STATES, SESSIONS_CALM, SESSIONS_OVERDUE, TOPICS, type Topic } from '@/data/fixtures';
import { COVERS } from '@/data/images';
import { useProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';

const FILTERS = ['All', 'Exam', 'Discussion', 'Certification', 'Presentation', 'Assignment', 'Personal'] as const;
type Filter = (typeof FILTERS)[number];

/**
 * Home and Home·overdue are one screen. Overdue is what the data looks like
 * after a missed night, not a separate destination — reach it with `/?overdue=1`.
 * The zero state (`/?empty=1`) is not a route either.
 */
export default function Home() {
  const p = usePalette();
  const profile = useProfile();
  const { width } = useWindowDimensions();
  const { overdue: overdueParam, empty } = useLocalSearchParams<{ overdue?: string; empty?: string }>();
  const overdue = overdueParam === '1';
  const [filter, setFilter] = useState<Filter>('All');

  const topics = useMemo(
    () => (filter === 'All' ? TOPICS : TOPICS.filter((t) => t.kind === filter)),
    [filter],
  );
  const sessions = overdue ? SESSIONS_OVERDUE : SESSIONS_CALM;
  const cardWidth = width - 64;

  const openSession = (n: number) =>
    router.push({ pathname: '/session/[id]', params: { id: String(n) } });

  if (empty === '1') {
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
          <Txt size={13.5} color={overdue ? p.flare : p.dim}>
            {overdue ? 'Monday was skipped. Tonight carries it.' : 'Tuesday 26 August · 40 minutes tonight'}
          </Txt>
        </View>
        <Pressable onPress={() => router.push('/account')} accessibilityLabel="Account">
          <Avatar name={profile.name} photo={profile.photo} size={48} ring={2} />
        </Pressable>
      </View>

      <SearchBar placeholder="Search topics and concepts" onPress={() => router.push('/topics')} />

      {overdue ? <OverdueBanner /> : null}

      <View style={{ gap: 14 }}>
        <SectionHead title="Your deadlines" link="See all" onLink={() => router.push('/topics')} />
        <PillTabs items={FILTERS} value={filter} onChange={setFilter} />

        {topics.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={cardWidth + 12}
            snapToAlignment="start"
            contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingTop: 4, paddingBottom: 8 }}>
            {topics.map((t) => (
              <View key={t.id} style={{ width: cardWidth }}>
                <TopicCover topic={t} overdue={overdue && t.id === 'bio101'} />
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
      </View>

      <View style={{ gap: 14 }}>
        <SectionHead
          title="Tonight"
          meta={overdue ? '65 min · carried' : '40 min · 3 sessions'}
          metaColor={overdue ? p.flare : undefined}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingHorizontal: 20, paddingBottom: 8 }}>
          {sessions.map((s) => (
            <SessionCard key={s.n} session={s} onPress={() => openSession(s.n)} />
          ))}
        </ScrollView>
      </View>
    </PageScreen>
  );
}

function TopicCover({ topic, overdue }: { topic: Topic; overdue: boolean }) {
  // Coral is for the deadline, so the countdown only turns coral when it is close.
  const urgent = topic.days <= 14;

  return (
    <CoverCard
      source={COVERS[topic.cover]}
      kicker={`${topic.course} · ${topic.kind}`}
      title={topic.title}
      cta={topic.stage === 'planned' ? 'See plan' : topic.stage === 'analysing' ? 'See progress' : 'Add materials'}
      onPress={() => router.push({ pathname: '/topic/[id]', params: { id: topic.id } })}
      badge={
        <GlassPill tone={urgent ? 'flare' : 'glass'}>
          <Icon name="clock" size={13} color="#fff" />
          <Txt role="mono" size={11} color="#fff">
            {`${overdue ? topic.days - 1 : topic.days} days`}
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

function OverdueBanner() {
  const p = usePalette();

  return (
    <View
      style={{
        marginHorizontal: 20,
        borderRadius: Radius.lg,
        padding: 14,
        paddingRight: 18,
        backgroundColor: p.flareSoft,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
      }}>
      <View
        style={{
          width: 46,
          height: 46,
          borderRadius: 23,
          backgroundColor: p.flare,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Txt role="displayBold" size={16} lh={18} color="#fff">
          1
        </Txt>
        <Txt role="mono" size={7.5} tracking={0.6} color="#fff">
          DAY
        </Txt>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Txt size={14} lh={19}>
          Tonight grows from 40 to 65 minutes to absorb Monday.
        </Txt>
        <Pressable onPress={() => router.push('/wont-fit')} hitSlop={6}>
          <Txt role="bodySemi" size={13} color={p.flare}>
            Reschedule instead
          </Txt>
        </Pressable>
      </View>
    </View>
  );
}
