import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  GlassPill,
  Icon,
  LoadError,
  Loading,
  MediaCard,
  Meter,
  PageScreen,
  PageTitle,
  PillTabs,
  IconButton,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { COVERS } from '@/data/images';
import { type TopicView, useTopics, viewTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { today } from '@/lib/calendar-date';

const VIEWS = ['All', 'Planned', 'In progress', 'Needs materials'] as const;
type ViewName = (typeof VIEWS)[number];

const MATCH: Record<ViewName, (t: TopicView) => boolean> = {
  All: () => true,
  Planned: (t) => t.stage === 'planned',
  // Files uploaded and waiting, or being read: either way, under way.
  'In progress': (t) => t.stage === 'analysed' || t.stage === 'analysing' || t.stage === 'uploaded',
  'Needs materials': (t) => t.stage === 'no-materials',
};

/** Every topic and deadline, soonest first. Plus has no topic limit. */
export default function Topics() {
  const p = usePalette();
  const [view, setView] = useState<ViewName>('All');
  const topicsQuery = useTopics();

  // The API already sends them soonest first.
  const now = today();
  const all = useMemo(() => (topicsQuery.data ?? []).map((t) => viewTopic(t, now)), [topicsQuery.data, now]);
  const topics = all.filter(MATCH[view]);
  const subtitle = !topicsQuery.isSuccess
    ? 'Soonest first'
    : all.length === 0
      ? 'No deadlines yet'
      : `${all.length === 1 ? '1 deadline' : `${all.length} deadlines`} · soonest first`;

  return (
    <PageScreen tabInset contentStyle={{ paddingTop: 8 }}>
      <PageTitle
        title="Topics"
        subtitle={subtitle}
        right={<IconButton name="plus" variant="ink" onPress={() => router.push('/create')} accessibilityLabel="New topic" />}
      />

      <PillTabs items={VIEWS} value={view} onChange={setView} />

      {topicsQuery.isPending ? <Loading label="Loading your topics" /> : null}
      {topicsQuery.isError ? (
        <LoadError message={errorMessage(topicsQuery.error)} onRetry={() => topicsQuery.refetch()} />
      ) : null}

      <View style={{ paddingHorizontal: 20, flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {topics.map((t) => (
          <View key={t.id} style={{ width: '48%', flexGrow: 1, maxWidth: '49%' }}>
            <MediaCard
              source={COVERS[t.cover]}
              width="100%"
              imageHeight={150}
              kicker={t.kindLabel}
              title={t.title}
              lines={[t.when]}
              onPress={() => router.push({ pathname: '/topic/[id]', params: { id: t.id } })}
              badge={
                <GlassPill tone={t.urgent ? 'flare' : 'glass'}>
                  <Txt role="mono" size={10.5} color="#fff">
                    {t.days > 0 ? `${t.days}d` : t.daysLabel}
                  </Txt>
                </GlassPill>
              }
              footer={
                t.stage === 'planned' ? (
                  <View style={{ gap: 5 }}>
                    <Meter value={t.progress} height={4} />
                    <Txt role="mono" size={10} color={p.ink}>
                      {`${Math.round(t.progress * 100)}% learned`}
                    </Txt>
                  </View>
                ) : (
                  <Txt role="mono" size={10} color={p.dim}>
                    {t.note}
                  </Txt>
                )
              }
            />
          </View>
        ))}

        <Pressable
          onPress={() => router.push('/create')}
          style={({ pressed }) => ({
            width: '48%',
            flexGrow: 1,
            maxWidth: '49%',
            minHeight: 250,
            borderRadius: Radius.md,
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: p.line,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            padding: 16,
            opacity: pressed ? 0.8 : 1,
          })}>
          <View
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: p.soft,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Icon name="plus" color={p.ink} />
          </View>
          <Txt role="bodySemi" size={14.5} style={{ textAlign: 'center' }}>
            New topic
          </Txt>
          <Txt size={12.5} lh={17} color={p.dim} style={{ textAlign: 'center' }}>
            Name a deadline and how long your evenings are.
          </Txt>
        </Pressable>
      </View>
    </PageScreen>
  );
}
