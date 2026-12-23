import { useNetworkState } from 'expo-network';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { EmptyState, Header, LoadError, Loading, PageScreen, PrimaryButton, StatTile, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { type ApiAdaptation, changesHeadline, useAdaptation } from '@/data/adapt';
import { hoursMinutes } from '@/data/analysis';
import { useIsWaiting, useRatingAnswer } from '@/data/tonight';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { daysBetween, shortDay, today } from '@/lib/calendar-date';

/** How long to show "Updating your plan" before saying plainly that the rating is waiting to send. */
const PATIENCE_MS = 6000;

/**
 * What the plan did in answer: a rating (`session`: the one just rated)
 * or a Won't-fit choice (`id`: the adaptation). The change list is the
 * scheduler's, as the server sent it, never worked out here (§8c). Until
 * the server has answered, this says the rating is saved and waiting, and
 * shows no changes.
 */
export default function Adapted() {
  const { session, id } = useLocalSearchParams<{ session?: string; id?: string }>();
  const byId = useAdaptation(id);
  const answer = useRatingAnswer(session);
  const waiting = useIsWaiting(session);
  const online = useNetworkState().isConnected !== false;
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);
  const toTonight = () => router.replace('/tonight');

  const adaptation = byId.data ?? (answer && 'adaptation' in answer ? answer.adaptation : undefined);
  if (adaptation) return <Changes adaptation={adaptation} />;

  let body: React.ReactNode;
  if (id) {
    body = byId.isError ? (
      <LoadError message={errorMessage(byId.error)} onRetry={() => void byId.refetch()} action={{ label: 'Back to Tonight', onPress: toTonight }} />
    ) : (
      <Loading label="Opening the change" />
    );
  } else if (answer && 'refused' in answer) {
    body = (
      <EmptyState kicker="Your rating" head="The plan didn’t take this rating." body={answer.refused} cta="Back to Tonight" onPress={toTonight} />
    );
  } else if (waiting && online && patient) {
    body = <Loading label="Updating your plan" />;
  } else if (waiting) {
    body = (
      <EmptyState
        kicker="Saved on this phone"
        head="Your rating is in."
        body={
          online
            ? 'Padayon can’t be reached just now. The rating sends by itself, and the plan adapts then. Tonight shows it as waiting until it has.'
            : 'It sends when you’re back online, and the plan adapts then. Tonight shows it as waiting until it has.'
        }
        cta="Back to Tonight"
        onPress={toTonight}
      />
    );
  } else {
    // Rated and sent before this run of the app: the plan has adapted, but its list isn't on this phone.
    body = (
      <EmptyState
        kicker="Your rating"
        head="Your plan has adapted to it."
        body="Tonight and the plan show where everything is now."
        cta="Back to Tonight"
        onPress={toTonight}
      />
    );
  }

  return (
    <PageScreen
      // Not "Plan updated": until the server has answered, nothing has changed yet.
      header={<Header title={id ? 'Plan updated' : 'Your rating'} backIcon="close" onBack={toTonight} />}
      scroll={false}
      contentStyle={{ justifyContent: 'center' }}>
      {body}
    </PageScreen>
  );
}

const TAG_WORD = { moved: 'MOVED', pushed: 'PUSHED', added: 'ADDED' } as const;
const CAUSE_WORD = { feedback: 'after your rating', raise: 'more minutes a night', cut: 'sections cut' } as const;

function clock(iso: string): string {
  const at = new Date(iso);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

function Changes({ adaptation: a }: { adaptation: ApiAdaptation }) {
  const p = usePalette();
  const daysLeft = Math.max(0, daysBetween(today(), a.deadline));
  const openPlan = () => router.replace({ pathname: '/topic/[id]/plan', params: { id: a.topicId } });

  return (
    <PageScreen
      header={
        <Header
          title="Plan updated"
          subtitle={`${clock(a.createdAt)} · ${CAUSE_WORD[a.cause]}`}
          backIcon="close"
          onBack={() => router.replace('/')}
          rightIcon="calendar"
          onRight={openPlan}
        />
      }
      footer={
        a.fits ? (
          <PrimaryButton label="Got it" onPress={() => router.replace('/')} />
        ) : (
          // The consequence chain goes on: replace, so back can't return here and choose twice.
          <PrimaryButton label="See the two options" onPress={() => router.replace({ pathname: '/wont-fit', params: { topic: a.topicId } })} />
        )
      }
      contentStyle={{ gap: 20 }}>
      <View style={{ paddingHorizontal: 22, gap: 6 }}>
        <Txt role="display" size={29} tracking={-1}>
          {/* A choice made on Won't fit is told by its outcome; a rating, by what it moved. */}
          {a.cause !== 'feedback' && a.fits ? 'The plan fits again' : changesHeadline(a.changes.length)}
        </Txt>
        <Txt size={15} lh={22} color={p.dim}>
          {`${a.headline}. The deadline, ${shortDay(a.deadline)}, stays where it is.`}
        </Txt>
        {!a.fits ? (
          <Txt size={15} lh={22} color={p.flare}>
            {`The nights left can’t hold it all: ${hoursMinutes(a.shortBy)} has nowhere to go. There are two ways to make it fit.`}
          </Txt>
        ) : null}
      </View>

      {a.changes.length ? (
        <View style={{ paddingHorizontal: 20, gap: 10 }}>
          {a.changes.map((ch, i) => (
            <View
              key={`${ch.tag}-${i}`}
              style={{ borderRadius: Radius.md, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, padding: 16, gap: 6 }}>
              <View
                style={{
                  alignSelf: 'flex-start',
                  borderRadius: 999,
                  backgroundColor: ch.tag === 'pushed' ? p.line : p.soft,
                  paddingVertical: 4,
                  paddingHorizontal: 10,
                }}>
                <Txt role="mono" size={10} tracking={1.2} color={ch.tag === 'pushed' ? p.dim : p.ink}>
                  {TAG_WORD[ch.tag]}
                </Txt>
              </View>
              <Txt role="bodySemi" size={15.5} lh={21}>
                {ch.what}
              </Txt>
              <Txt size={13.5} lh={19} color={p.dim}>
                {ch.why}
              </Txt>
            </View>
          ))}
        </View>
      ) : (
        <Txt size={14} lh={20} color={p.dim} style={{ paddingHorizontal: 22 }}>
          {a.cause === 'cut'
            ? 'Everything else stays on its night.'
            : 'The plan already had room for this. Everything stays on its night.'}
        </Txt>
      )}

      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile
          value={`${a.minutesAfter} min`}
          label={a.minutesAfter === a.minutesBefore ? 'A night' : `A night, was ${a.minutesBefore}`}
        />
        <StatTile value={String(daysLeft)} label={daysLeft === 1 ? 'Day to the deadline' : 'Days to the deadline'} />
        {a.fits ? (
          <StatTile value="On track" label="Everything fits" filled />
        ) : (
          <StatTile value={`${hoursMinutes(a.shortBy)} short`} label="Won’t fit as it is" valueColor={p.flare} />
        )}
      </View>
    </PageScreen>
  );
}
