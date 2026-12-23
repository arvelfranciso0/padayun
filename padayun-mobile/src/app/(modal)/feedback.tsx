import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Chip, EmptyState, Header, PageScreen, PrimaryButton, SelectableCard, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { CONFIDENCE, HARD_TAGS, type Level } from '@/data/adapt';
import { SESSION_LABEL, type SessionType } from '@/data/plans';
import { useRateSession } from '@/data/tonight';
import { usePalette } from '@/hooks/use-theme';

/** What the player (or Tonight's "Rate it") hands over, so this screen needs no network and no list to find the session in. */
export type FeedbackParams = { id: string; title: string; type: SessionType; minutes: string; doneOn: string };

const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Rating a finished session. The rating is saved on the phone at once and
 * sent when it can be; what the plan does in answer comes from the server
 * (§8c). `replace`, not `push`, all along feedback → adapted → wont-fit, so
 * the back gesture can't rate the same session twice.
 */
export default function Feedback() {
  const p = usePalette();
  const params = useLocalSearchParams<Partial<FeedbackParams>>();
  const rate = useRateSession();
  const [level, setLevel] = useState<Level | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const close = () => router.replace('/tonight');

  if (!params.id) {
    return (
      <PageScreen scroll={false} contentStyle={{ justifyContent: 'center' }}>
        <EmptyState
          kicker="Rating"
          head="There’s no session to rate here."
          body="Finish a session from Tonight, and rate it as it ends."
          cta="Back to Tonight"
          onPress={close}
        />
      </PageScreen>
    );
  }
  const sessionId = params.id;
  const type = params.type && params.type in SESSION_LABEL ? SESSION_LABEL[params.type] : null;
  const minutes = Number(params.minutes);

  const toggleTag = (t: string) => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  const submit = async () => {
    if (level === null || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      await rate({ id: sessionId, completedOn: isDate(params.doneOn) ? params.doneOn : null }, { level, hardTags: tags });
      router.replace({ pathname: '/adapted', params: { session: sessionId } });
    } catch {
      setSaving(false);
      setFailure('This phone couldn’t save your rating. Try again; if it keeps failing, check the phone has free storage.');
    }
  };

  return (
    <PageScreen
      header={
        <Header
          title="Session done"
          subtitle={[type, Number.isFinite(minutes) && minutes > 0 ? `${minutes} min` : null].filter(Boolean).join(' · ') || undefined}
          backIcon="close"
          onBack={close}
        />
      }
      footer={
        <>
          {failure ? (
            <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert" style={{ textAlign: 'center' }}>
              {failure}
            </Txt>
          ) : null}
          <PrimaryButton
            label={level === null ? 'Pick one to continue' : saving ? 'Updating your plan…' : 'Update my plan'}
            disabled={level === null || saving}
            onPress={submit}
          />
        </>
      }
      contentStyle={{ paddingHorizontal: 20, gap: 20 }}>
      <Txt role="display" size={29} lh={34} tracking={-1}>
        {params.title ? `How well do you know ${params.title} now?` : 'How well do you know it now?'}
      </Txt>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }} accessibilityRole="radiogroup">
        {CONFIDENCE.map((c) => {
          const on = level === c.level;
          // The two low levels answer in coral: this is a miss, not a win.
          const warm = c.bars <= 2;

          return (
            <SelectableCard
              key={c.level}
              selected={on}
              tone={warm ? 'flare' : 'ink'}
              onPress={() => setLevel(c.level)}
              style={{
                width: '47.8%',
                aspectRatio: 1.15,
                borderRadius: Radius.xl,
                padding: 16,
                justifyContent: 'space-between',
              }}>
              <View style={{ flexDirection: 'row', gap: 4, alignItems: 'flex-end', height: 22 }}>
                {[0, 1, 2, 3].map((i) => (
                  <View
                    key={i}
                    style={{
                      width: 6,
                      height: 8 + i * 4,
                      borderRadius: 999,
                      backgroundColor:
                        i < c.bars
                          ? on
                            ? 'rgba(255,255,255,0.9)'
                            : warm
                              ? p.flare
                              : p.ink
                          : on
                            ? 'rgba(255,255,255,0.3)'
                            : p.soft,
                    }}
                  />
                ))}
              </View>

              <View style={{ gap: 3 }}>
                <Txt role="display" size={16.5} color={on ? '#fff' : p.text}>
                  {c.label}
                </Txt>
                <Txt role="mono" size={10.5} color={on ? 'rgba(255,255,255,0.85)' : p.dim}>
                  {c.effect}
                </Txt>
              </View>
            </SelectableCard>
          );
        })}
      </View>

      {level !== null ? (
        <View style={{ gap: 12 }}>
          <Txt role="bodySemi" size={14}>
            What was hard? Optional.
          </Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {HARD_TAGS.map((t) => (
              <Chip key={t} label={t} selected={tags.includes(t)} onPress={() => toggleTag(t)} />
            ))}
          </View>
        </View>
      ) : null}
    </PageScreen>
  );
}
