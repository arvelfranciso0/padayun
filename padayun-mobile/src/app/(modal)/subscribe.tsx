import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { GlassPill, HeroScreen, Icon, InkPanel, PrimaryButton, Txt } from '@/components/pad';
import { Elevation, Radius } from '@/constants/theme';
import { PLANS, SUB_FEATURES } from '@/data/fixtures';
import { COVERS } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';

/** Subscribe's ✕ dismisses to Home. */
export default function Subscribe() {
  const p = usePalette();
  const [plan, setPlan] = useState('term');

  const chosen = PLANS.find((x) => x.id === plan)!;
  const finePrint = `Then ${chosen.price} ${
    chosen.id === 'month' ? 'a month' : `per ${chosen.per}`
  }. Cancel before 3 Sep and you pay nothing.`;

  return (
    <HeroScreen
      source={COVERS['night-desk']}
      heroHeight={290}
      backIcon="close"
      onBack={() => router.replace('/')}
      overlay={
        <View style={{ gap: 10 }}>
          <GlassPill>
            <Txt role="mono" size={10.5} tracking={1.2} color="#fff">
              7 DAYS FREE
            </Txt>
          </GlassPill>
          <Txt role="display" size={30} lh={34} tracking={-1.1} color="#fff">
            Keep the plan adapting.
          </Txt>
        </View>
      }
      footer={
        <>
          <PrimaryButton label="Start 7 days free" onPress={() => router.replace('/')} />
          <Txt size={12} lh={17} color={p.dim} style={{ textAlign: 'center' }}>
            {finePrint}
          </Txt>
        </>
      }>
      <Txt size={15} lh={22} color={p.dim} style={{ paddingHorizontal: 22 }}>
        Free covers one topic. Everything after that, more deadlines, more material and the
        rescheduling, is Plus.
      </Txt>

      <View style={{ paddingHorizontal: 20, gap: 10 }} accessibilityRole="radiogroup">
        {PLANS.map((pl) => {
          const on = plan === pl.id;

          const row = (
            <>
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  borderWidth: on ? 0 : 1.5,
                  borderColor: p.line,
                  backgroundColor: on ? '#fff' : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {on ? <Icon name="check" size={15} color={p.fold} stroke={2.4} /> : null}
              </View>

              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Txt role="display" size={16} tracking={-0.3} color={on ? '#fff' : p.text}>
                    {pl.name}
                  </Txt>
                  {pl.save ? (
                    <View
                      style={{
                        borderRadius: 999,
                        paddingVertical: 4,
                        paddingHorizontal: 9,
                        backgroundColor: on ? 'rgba(255,255,255,0.20)' : p.soft,
                      }}>
                      <Txt role="mono" size={9.5} color={on ? '#fff' : p.ink}>
                        {pl.save}
                      </Txt>
                    </View>
                  ) : null}
                </View>
                <Txt role="mono" size={10.5} color={on ? 'rgba(255,255,255,0.85)' : p.dim}>
                  {pl.note}
                </Txt>
              </View>

              <View style={{ alignItems: 'flex-end' }}>
                <Txt role="display" size={19} tracking={-0.6} color={on ? '#fff' : p.text}>
                  {pl.price}
                </Txt>
                <Txt role="mono" size={10} color={on ? 'rgba(255,255,255,0.85)' : p.dim}>
                  {pl.per}
                </Txt>
              </View>
            </>
          );

          const shape = {
            borderRadius: Radius.lg,
            paddingVertical: 16,
            paddingHorizontal: 18,
            flexDirection: 'row' as const,
            alignItems: 'center' as const,
            gap: 14,
          };

          return (
            <Pressable
              key={pl.id}
              onPress={() => setPlan(pl.id)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}>
              {on ? (
                <InkPanel style={{ ...shape, ...Elevation.primary }}>{row}</InkPanel>
              ) : (
                <View style={{ ...shape, backgroundColor: p.card, borderWidth: 1, borderColor: p.line }}>
                  {row}
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      <View style={{ paddingHorizontal: 22, gap: 12 }}>
        {SUB_FEATURES.map(([label, included]) => (
          <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                backgroundColor: included ? p.ink : p.soft,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Icon name={included ? 'check' : 'minus'} size={14} color={included ? p.onInk : p.dim} stroke={2.4} />
            </View>
            <Txt size={14} lh={20} color={included ? p.text : p.dim} style={{ flex: 1 }}>
              {label}
            </Txt>
          </View>
        ))}
      </View>

      <Pressable onPress={() => router.replace('/')} style={{ alignSelf: 'center', padding: 6 }}>
        <Txt role="bodySemi" size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
          Stay on the free plan
        </Txt>
      </Pressable>
    </HeroScreen>
  );
}
