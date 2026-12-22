import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import {
  Card,
  GlassPill,
  HeroScreen,
  Icon,
  Meter,
  PrimaryButton,
  ProgressRing,
  Txt,
} from '@/components/pad';
import { Elevation, Radius } from '@/constants/theme';
import { CONCEPTS, SESSIONS_CALM } from '@/data/fixtures';
import { SECTION_ART } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';

/**
 * The player. Its ✕ dismisses to Tonight, not back into the stack. All of the
 * content is bundled, so a dropped connection mid-session changes nothing.
 */
export default function Player() {
  const p = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const session = SESSIONS_CALM.find((s) => String(s.n) === id) ?? SESSIONS_CALM[0];
  const [index, setIndex] = useState(0);

  const concept = CONCEPTS[index];
  const last = index === CONCEPTS.length - 1;
  const progress = (index + 1) / CONCEPTS.length;
  const total = parseInt(session.min, 10);

  const next = () => (last ? router.replace('/feedback') : setIndex(index + 1));

  return (
    <HeroScreen
      source={SECTION_ART[session.art]}
      heroHeight={250}
      backIcon="close"
      onBack={() => router.replace('/tonight')}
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
              {`${index + 1}/${CONCEPTS.length}`}
            </Txt>
          </ProgressRing>
        </View>
      }
      overlay={
        <GlassPill>
          <Txt role="mono" size={10.5} tracking={1.2} color="#fff">
            {`${session.type.toUpperCase()} · ${session.min.toUpperCase()}`}
          </Txt>
        </GlassPill>
      }
      footer={
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 }}>
            <View style={{ flex: 1 }}>
              <Meter value={progress} />
            </View>
            <Txt role="mono" size={10.5} color={p.dim}>
              {`${total - Math.round(progress * total)} min left`}
            </Txt>
          </View>
          <PrimaryButton label={last ? 'Finish session' : 'Next concept'} onPress={next} />
        </>
      }>
      <View style={{ paddingHorizontal: 22, gap: 8 }}>
        <Txt role="mono" size={11} color={p.dim}>
          Nervous system
        </Txt>
        <Txt role="display" size={34} lh={38} tracking={-1.2}>
          {concept.name}
        </Txt>
        <Txt size={18} lh={27} style={{ paddingTop: 6 }}>
          {concept.lede}
        </Txt>
      </View>

      <View style={{ paddingHorizontal: 20, gap: 9 }}>
        {concept.pts.map((text, i) => (
          <Card
            key={text}
            style={{
              borderRadius: Radius.sm,
              paddingVertical: 15,
              paddingHorizontal: 16,
              flexDirection: 'row',
              gap: 13,
            }}>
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
            BIO101_Handout3.pdf · p. 12–14
          </Txt>
        </View>
        <Txt role="bodySemi" size={13} color={p.ink}>
          Open
        </Txt>
      </View>
    </HeroScreen>
  );
}
