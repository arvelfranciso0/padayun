import { router } from 'expo-router';
import { View } from 'react-native';

import {
  Card,
  CoverCard,
  EmptyState,
  GlassPill,
  IconButton,
  LoadError,
  Loading,
  PageScreen,
  PageTitle,
  SectionHead,
  SessionCard,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { LEVEL_LABEL } from '@/data/adapt';
import { artForSection } from '@/data/images';
import { partLabel, SESSION_LABEL, sessionTitle } from '@/data/plans';
import { type ApiTonightSession, feedbackRoute, sessionSource, useTonight } from '@/data/tonight';
import { useTopics } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { longDay, shortDay, today } from '@/lib/calendar-date';

const minutesOf = (sessions: ApiTonightSession[]) => sessions.reduce((sum, s) => sum + s.minutes, 0);

/**
 * Tonight's sessions across every topic, and any carried from a night that
 * was missed (§2: carried, not dropped). The first one not done is the
 * hero. Everything here, concept cards included, is kept on the device, so
 * it opens without a connection (§8c).
 */
export default function Tonight() {
  const p = usePalette();
  const { query, tonight, waiting } = useTonight();
  const topics = useTopics();
  const now = today();

  const openSession = (id: string) => router.push({ pathname: '/session/[id]', params: { id } });

  if (!tonight) {
    return (
      <PageScreen tabInset contentStyle={{ paddingTop: 8 }}>
        <PageTitle title="Tonight" subtitle={longDay(now)} />
        {query.isError ? (
          <LoadError message={errorMessage(query.error)} onRetry={() => query.refetch()} />
        ) : (
          <Loading label="Loading tonight" />
        )}
      </PageScreen>
    );
  }

  const { sessions, missed } = tonight;
  const todo = [...missed, ...sessions].filter((s) => !s.completedOn);
  const [first, ...queue] = todo;
  const done = sessions.filter((s) => s.completedOn);
  const tonightMinutes = minutesOf(sessions);
  const carried = minutesOf(missed);

  const subtitle = [
    longDay(now),
    sessions.length ? `${tonightMinutes} min` : null,
    carried ? `${carried} min carried` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (sessions.length === 0 && missed.length === 0) {
    const planned = topics.data?.some((t) => t.hasPlan) ?? false;
    return (
      <PageScreen tabInset scroll={false} contentStyle={{ justifyContent: 'center' }}>
        {planned ? (
          <EmptyState
            kicker={longDay(now)}
            head="Nothing planned tonight."
            body="A rest day, or a night the plan didn’t need. The calendar shows what’s next."
            cta="Open the calendar"
            onPress={() => router.push('/calendar')}
          />
        ) : (
          <EmptyState
            kicker={longDay(now)}
            head="No plan yet."
            body="Build a plan from a topic’s files, and each night’s sessions show up here."
            cta="See your topics"
            onPress={() => router.push('/topics')}
          />
        )}
      </PageScreen>
    );
  }

  return (
    <PageScreen tabInset contentStyle={{ paddingTop: 8 }}>
      <PageTitle
        title="Tonight"
        subtitle={subtitle}
        right={<IconButton name="calendar" onPress={() => router.push('/calendar')} accessibilityLabel="Calendar" />}
      />

      {tonight.savedAt !== null ? (
        <Card style={{ marginHorizontal: 20, borderRadius: Radius.sm, padding: 14 }}>
          <Txt size={13.5} lh={19} color={p.dim}>
            {`You’re offline, so this is the copy saved on this phone at ${clock(tonight.savedAt)}. Sessions you finish are kept here and sent once you’re back online.`}
          </Txt>
        </Card>
      ) : null}

      {first ? (
        <View style={{ paddingHorizontal: 20 }}>
          <CoverCard
            source={artForSection(first.section.title)}
            height={330}
            kicker={`Up next · ${SESSION_LABEL[first.type]}`}
            title={sessionTitle(first)}
            cta="Begin session"
            onPress={() => openSession(first.id)}
            badge={
              <GlassPill tone={first.on < now ? 'flare' : 'glass'}>
                <Txt role="mono" size={11} color="#fff">
                  {first.on < now ? `Missed ${shortDay(first.on)} · ${first.minutes} min` : `${first.minutes} min`}
                </Txt>
              </GlassPill>
            }
            meta={
              <Txt role="mono" size={11} color="rgba(255,255,255,0.85)" numberOfLines={2}>
                {[first.topic.name, sessionSource(first)].filter(Boolean).join(' · ')}
              </Txt>
            }
          />
        </View>
      ) : (
        <Card style={{ marginHorizontal: 20, borderRadius: Radius.lg, padding: 20, gap: 6 }}>
          <Txt role="display" size={20}>
            Done for tonight.
          </Txt>
          <Txt size={14} lh={21} color={p.dim}>
            {`${done.length === 1 ? '1 session' : `${done.length} sessions`}, ${minutesOf(done)} minutes. Padayon.`}
          </Txt>
        </Card>
      )}

      {queue.length ? (
        <View style={{ gap: 12 }}>
          <SectionHead title="After that" meta={`${queue.length} more`} />
          <View style={{ paddingHorizontal: 20, gap: 10 }}>
            {queue.map((s, i) => (
              <Row key={s.id} session={s} n={i + 2} now={now} onPress={() => openSession(s.id)} />
            ))}
          </View>
        </View>
      ) : null}

      {done.length ? (
        <View style={{ gap: 12 }}>
          <SectionHead title="Done tonight" meta={`${minutesOf(done)} min`} />
          <View style={{ paddingHorizontal: 20, gap: 10 }}>
            {done.map((s, i) => (
              <Row
                key={s.id}
                session={s}
                n={i + 1}
                now={now}
                status={
                  // Not rated yet: the one thing left to do with it. Rated: what was said, quietly.
                  !s.rating
                    ? { label: 'Rate it', tone: 'ink' }
                    : waiting.has(s.id)
                      ? { label: 'Waiting to send', tone: 'dim' }
                      : { label: LEVEL_LABEL[s.rating], tone: 'dim' }
                }
                onPress={() => (s.rating ? openSession(s.id) : router.push(feedbackRoute(s)))}
              />
            ))}
          </View>
        </View>
      ) : null}

      {first && !queue.length ? (
        <Txt size={13} color={p.dim} style={{ textAlign: 'center', paddingHorizontal: 40 }}>
          Then you are done for tonight. Padayon.
        </Txt>
      ) : null}
    </PageScreen>
  );
}

function Row({
  session,
  n,
  now,
  status,
  onPress,
}: {
  session: ApiTonightSession;
  n: number;
  now: string;
  status?: { label: string; tone: 'ink' | 'dim' };
  onPress: () => void;
}) {
  return (
    <SessionCard
      variant="row"
      source={artForSection(session.section.title)}
      status={status}
      onPress={onPress}
      session={{
        n,
        type: SESSION_LABEL[session.type],
        title: sessionTitle(session),
        min: `${session.minutes} min`,
        src: [session.on < now ? `Missed ${shortDay(session.on)}` : null, session.topic.name, partLabel(session)]
          .filter(Boolean)
          .join(' · '),
        art: 'nervous',
      }}
    />
  );
}

/** "21:40", in the phone's own time. */
function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
