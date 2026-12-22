import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Chip, Header, PageScreen, PrimaryButton, SelectableCard, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { CONFIDENCE, HARD_TAGS } from '@/data/fixtures';
import { usePalette } from '@/hooks/use-theme';

/**
 * The rating can be applied optimistically; the adaptation it triggers cannot.
 * `replace`, not `push`, so the back gesture can't re-rate this session.
 */
export default function Feedback() {
  const p = usePalette();
  const [level, setLevel] = useState<number | null>(null);
  const [tags, setTags] = useState<string[]>([]);

  const toggleTag = (t: string) =>
    setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  return (
    <PageScreen
      header={
        <Header
          title="Session 1 done"
          subtitle="Learn · 20 min"
          backIcon="close"
          onBack={() => router.replace('/tonight')}
        />
      }
      footer={
        <PrimaryButton
          label={level === null ? 'Pick one to continue' : 'Update my plan'}
          disabled={level === null}
          onPress={() => router.replace('/adapted')}
        />
      }
      contentStyle={{ paddingHorizontal: 20, gap: 20 }}>
      <Txt role="display" size={29} lh={34} tracking={-1}>
        How well do you know neurons now?
      </Txt>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {CONFIDENCE.map((c) => {
          const on = level === c.lvl;
          // The two low levels answer in coral: this is a miss, not a win.
          const warm = c.lvl <= 2;

          return (
            <SelectableCard
              key={c.lvl}
              selected={on}
              tone={warm ? 'flare' : 'ink'}
              onPress={() => setLevel(c.lvl)}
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
                        i < c.lvl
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
