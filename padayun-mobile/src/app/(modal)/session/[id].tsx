import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import {
  Card,
  EmptyState,
  GhostButton,
  GlassPill,
  HeroScreen,
  Icon,
  Loading,
  Meter,
  PageScreen,
  PrimaryButton,
  ProgressRing,
  Txt,
} from '@/components/pad';
import { Elevation, Radius } from '@/constants/theme';
import { artForSection } from '@/data/images';
import { SESSION_LABEL } from '@/data/plans';
import { type ApiConceptCard, type ApiTonightSession, feedbackRoute, pagesLabel, useFinishSession, useTonight } from '@/data/tonight';
import { usePalette } from '@/hooks/use-theme';
import { today } from '@/lib/calendar-date';

/**
 * Where each open session was left, so stepping out and back in picks up
 * at the same card. In memory only: a restart begins the session again.
 */
const stepOf = new Map<string, number>();

/**
 * The player. Its ✕ dismisses to Tonight, not back into the stack. It reads
 * only what Tonight keeps on the device, so a dropped connection
 * mid-session changes nothing; finishing is saved on the phone first and
 * sent when it can be (§8c).
 */
export default function Player() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { query, tonight } = useTonight();
  const close = () => router.replace('/tonight');

  const session = tonight && [...tonight.missed, ...tonight.sessions].find((s) => s.id === id);

  if (!session) {
    return (
      <PageScreen scroll={false} contentStyle={{ justifyContent: 'center' }}>
        {!tonight && !query.isError ? (
          <Loading label="Opening the session" />
        ) : (
          <EmptyState
            kicker="Session"
            head="This session isn’t on tonight’s list."
            body="It may be for another night, or the plan was rebuilt since. Tonight has what’s due now."
            cta="Back to Tonight"
            onPress={close}
          />
        )}
      </PageScreen>
    );
  }

  return <Playing key={session.id} session={session} onClose={close} />;
}

function Playing({ session, onClose }: { session: ApiTonightSession; onClose: () => void }) {
  const p = usePalette();
  const finish = useFinishSession();
  const [index, setIndexState] = useState(() => stepOf.get(session.id) ?? 0);
  const [shown, setShown] = useState(session.type !== 'review');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // A section the analysis found no concepts in is one card: the section itself.
  const cards: (ApiConceptCard | null)[] = session.concepts.length ? session.concepts : [null];
  const step = Math.min(index, cards.length - 1);
  const card = cards[step]!;
  const last = step === cards.length - 1;
  const progress = (step + 1) / cards.length;
  // Time still ahead, the card on screen included: a one-card session starts at its full length.
  const minutesLeft = session.minutes - Math.round((step / cards.length) * session.minutes);
  const done = !!session.completedOn;

  const setIndex = (next: number) => {
    stepOf.set(session.id, next);
    setIndexState(next);
    setShown(session.type !== 'review');
  };

  const next = async () => {
    if (!last) return setIndex(step + 1);
    // Finished and rated already: nothing more to ask.
    if (done && session.rating) return onClose();
    // Finished but not rated (closed before rating last time): straight to the rating.
    if (done) return router.replace(feedbackRoute(session));
    setSaving(true);
    setFailure(null);
    try {
      await finish(session.id);
      stepOf.delete(session.id);
      // On to the rating: replace, so back can't reopen a session already finished.
      router.replace(feedbackRoute({ ...session, completedOn: today() }));
    } catch {
      setSaving(false);
      setFailure('This phone couldn’t save that the session is done. Try again; if it keeps failing, check the phone has free storage.');
    }
  };

  const pages = card ? pagesLabel(card.pages) : pagesLabel(session.section.pages);

  return (
    <HeroScreen
      source={artForSection(session.section.title)}
      heroHeight={250}
      backIcon="close"
      onBack={onClose}
      right={
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            backgroundColor: p.card,
            alignItems: 'center',
            justifyContent: 'center',
            ...Elevation.low,
          }}>
          <ProgressRing value={progress} size={42} stroke={4}>
            <Txt role="mono" size={10}>
              {`${step + 1}/${cards.length}`}
            </Txt>
          </ProgressRing>
        </View>
      }
      overlay={
        <GlassPill>
          <Txt role="mono" size={10.5} tracking={1.2} color="#fff">
            {`${SESSION_LABEL[session.type].toUpperCase()} · ${session.minutes} MIN`}
          </Txt>
        </GlassPill>
      }
      footer={
        <>
          {failure ? (
            <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert" style={{ paddingHorizontal: 4 }}>
              {failure}
            </Txt>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 }}>
            <View style={{ flex: 1 }}>
              <Meter value={progress} />
            </View>
            <Txt role="mono" size={10.5} color={p.dim}>
              {done ? 'Done' : `${minutesLeft} min left`}
            </Txt>
          </View>
          <PrimaryButton
            label={saving ? 'Saving…' : !last ? 'Next concept' : done ? (session.rating ? 'Back to Tonight' : 'Rate this session') : 'Finish session'}
            disabled={saving}
            onPress={() => void next()}
          />
        </>
      }>
      <View style={{ paddingHorizontal: 22, gap: 8 }}>
        <Txt role="mono" size={11} color={p.dim} numberOfLines={1}>
          {card ? `${session.topic.name} · ${session.section.title}` : session.topic.name}
        </Txt>
        <Txt role="display" size={34} lh={38} tracking={-1.2}>
          {card ? card.name : session.section.title}
        </Txt>
        <Txt size={18} lh={27} style={{ paddingTop: 6 }}>
          {card
            ? card.lede
            : 'No concepts were picked out of this section, so study it straight from your file.'}
        </Txt>
      </View>

      {card ? (
        shown ? (
          <View style={{ paddingHorizontal: 20, gap: 9 }}>
            {card.focusPoints.map((text, i) => (
              <Card
                key={`${i}-${text}`}
                style={{ borderRadius: Radius.sm, paddingVertical: 15, paddingHorizontal: 16, flexDirection: 'row', gap: 13 }}>
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 13,
                    backgroundColor: p.soft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Txt role="mono" size={11} color={p.ink}>
                    {i + 1}
                  </Txt>
                </View>
                <Txt size={15.5} lh={23} style={{ flex: 1 }}>
                  {text}
                </Txt>
              </Card>
            ))}
          </View>
        ) : (
          <View style={{ paddingHorizontal: 20, gap: 10 }}>
            <Txt size={14.5} lh={21} color={p.dim}>
              {`Review: recall its ${card.focusPoints.length === 1 ? 'key point' : `${card.focusPoints.length} key points`} before you look.`}
            </Txt>
            <GhostButton label="Show the points" onPress={() => setShown(true)} />
          </View>
        )
      ) : null}

      <View
        style={{
          marginHorizontal: 20,
          borderRadius: Radius.sm,
          padding: 14,
          backgroundColor: p.soft,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 12,
            backgroundColor: p.card,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Icon name="file" size={20} color={p.ink} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt role="bodySemi" size={13.5}>
            From your material
          </Txt>
          <Txt role="mono" size={10.5} color={p.dim}>
            {[session.section.fileName ?? 'Your file', pages].filter(Boolean).join(' · ')}
          </Txt>
        </View>
      </View>
    </HeroScreen>
  );
}
