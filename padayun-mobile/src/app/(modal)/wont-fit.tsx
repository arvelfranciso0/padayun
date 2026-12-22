import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Card, Header, InkPanel, PageScreen, PrimaryButton, SelectableCard, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { hm, neededMinutes } from '@/data/fixtures';
import { usePalette } from '@/hooks/use-theme';

/**
 * Two options, both costed, both with their risk stated. Neither moves the exam
 * date — that is the whole point of the screen.
 */
export default function WontFit() {
  const p = usePalette();
  const [option, setOption] = useState<'a' | 'b' | null>(null);

  const needed = neededMinutes([]);
  const available = 11 * 40;
  const short = Math.max(0, needed - available);
  const raised = Math.ceil(needed / 11 / 5) * 5;
  const cutSaved = Math.round((30 + 48) * 1.25);

  const options = [
    {
      key: 'a' as const,
      title: `Add ${raised - 40} min a night`,
      cost: `${raised} min`,
      body: `Every system stays in. Eleven evenings at ${raised} minutes instead of 40.`,
      risk: 'Heaviest night: Thu 4 Sep, 70 min.',
      tint: p.ink,
      pillBg: p.soft,
    },
    {
      key: 'b' as const,
      title: 'Cut two systems',
      cost: '40 min',
      body: `Drop excretory and endocrine — ${hm(cutSaved)} back. Keep the six that carry the most marks.`,
      risk: 'Those two were 12% of past papers.',
      tint: p.flare,
      pillBg: p.flareSoft,
    },
  ];

  return (
    <PageScreen
      header={
        <Header
          title="Won't fit"
          subtitle="Human Body Systems · exam Sat 6 Sep"
          backIcon="close"
          onBack={() => router.replace('/')}
        />
      }
      footer={
        <>
          <PrimaryButton
            label={
              option === null
                ? 'Choose an option'
                : option === 'a'
                  ? `Go to ${raised} min a night`
                  : 'Drop the two systems'
            }
            disabled={option === null}
            tone={option === 'b' ? 'flare' : 'ink'}
            onPress={() => router.replace('/')}
          />
          <Txt size={12.5} color={p.dim} style={{ textAlign: 'center' }}>
            Neither option moves the exam date. Padayon lang.
          </Txt>
        </>
      }
      contentStyle={{ paddingHorizontal: 20, gap: 18 }}>
      <Txt role="display" size={28} lh={33} tracking={-1}>
        The plan no longer fits in 11 days
      </Txt>

      <Card style={{ borderRadius: Radius.lg, padding: 18, gap: 12 }}>
        <View style={{ flexDirection: 'row', height: 12, borderRadius: 999, overflow: 'hidden', backgroundColor: p.soft }}>
          <InkPanel style={{ width: `${(available / needed) * 100}%`, borderRadius: 0 }} />
          <View style={{ flex: 1, backgroundColor: p.flare }} />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
          {[
            { v: '11 days', k: 'Left before the exam', c: p.text },
            { v: hm(available), k: 'Available at 40/night', c: p.ink },
            { v: `${hm(short)} short`, k: 'Work with nowhere to go', c: p.flare },
          ].map((g) => (
            <View key={g.k} style={{ gap: 2, flex: 1 }}>
              <Txt role="mono" size={13} color={g.c}>
                {g.v}
              </Txt>
              <Txt size={10.5} lh={14} color={p.dim}>
                {g.k}
              </Txt>
            </View>
          ))}
        </View>
      </Card>

      <View style={{ gap: 11 }}>
        {options.map((o) => {
          const on = option === o.key;

          return (
            <SelectableCard
              key={o.key}
              selected={false}
              onPress={() => setOption(o.key)}
              style={{
                borderRadius: Radius.xl,
                paddingVertical: 17,
                paddingHorizontal: 18,
                gap: 8,
                backgroundColor: on ? o.pillBg : p.card,
                borderColor: on ? o.tint : p.line,
              }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}>
                <Txt role="display" size={17.5} tracking={-0.4} style={{ flex: 1 }}>
                  {o.title}
                </Txt>
                <View
                  style={{
                    borderRadius: 999,
                    backgroundColor: o.pillBg,
                    paddingVertical: 5,
                    paddingHorizontal: 11,
                  }}>
                  <Txt role="mono" size={11} color={o.tint}>
                    {o.cost}
                  </Txt>
                </View>
              </View>

              <Txt size={13.5} lh={20} color={p.dim}>
                {o.body}
              </Txt>
              <Txt role="mono" size={10.5} color={o.tint}>
                {o.risk}
              </Txt>
            </SelectableCard>
          );
        })}
      </View>
    </PageScreen>
  );
}
