import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  Card,
  Header,
  Icon,
  InkPanel,
  Kicker,
  MinutesStepper,
  PageScreen,
  PrimaryButton,
  Txt,
} from '@/components/pad';
import { Elevation, Radius } from '@/constants/theme';
import { KINDS } from '@/data/fixtures';
import { COVERS, KIND_COVER } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

const TITLES = ['What is this for?', 'What is it called?', 'When is it, and how long a night?'];

/** The 3-step wizard is one route — the step is local state, not a destination. */
export default function Create() {
  const p = usePalette();
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState('Exam');
  const [minutes, setMinutes] = useState(40);

  const back = () => (step === 1 ? goBack('/') : setStep(step - 1));
  const next = () =>
    step === 3
      ? router.replace({ pathname: '/topic/[id]/materials', params: { id: 'bio101' } })
      : setStep(step + 1);

  return (
    <PageScreen
      header={
        <View style={{ gap: 16 }}>
          <Header
            title="New topic"
            subtitle={`Step ${step} of 3`}
            onBack={back}
            backIcon={step === 1 ? 'close' : 'back'}
          />
          <View style={{ paddingHorizontal: 22, flexDirection: 'row', gap: 6 }}>
            {[1, 2, 3].map((n) => (
              <View
                key={n}
                style={{ flex: 1, height: 4, borderRadius: 999, backgroundColor: n <= step ? p.ink : p.soft }}
              />
            ))}
          </View>
        </View>
      }
      footer={<PrimaryButton label={step === 3 ? 'Add materials' : 'Continue'} onPress={next} />}
      contentStyle={{ paddingHorizontal: 20, gap: 20 }}>
      <Txt role="display" size={29} lh={34} tracking={-1}>
        {TITLES[step - 1]}
      </Txt>

      {step === 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {KINDS.map((k) => (
            <KindTile
              key={k}
              kind={k}
              selected={kind === k}
              onPress={() => {
                setKind(k);
                setStep(2);
              }}
            />
          ))}
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: 14 }}>
          <Card style={{ borderRadius: Radius.lg, padding: 20, gap: 8 }}>
            <Kicker size={9.5}>{`${kind} title`}</Kicker>
            <Txt role="bodyMedium" size={22} tracking={-0.5}>
              Human Body Systems
              <Txt role="bodyMedium" size={22} color={p.ink}>
                |
              </Txt>
            </Txt>
          </Card>
          <Txt size={14} lh={21} color={p.dim}>
            Whatever your lecturer calls it. Materials get matched to this name later.
          </Txt>
        </View>
      ) : null}

      {step === 3 ? (
        <View style={{ gap: 12 }}>
          <InkPanel
            style={{
              borderRadius: Radius.xl,
              padding: 20,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              ...Elevation.primary,
            }}>
            <View style={{ gap: 3 }}>
              <Txt role="mono" size={10} tracking={1.2} color="rgba(255,255,255,0.85)">
                DEADLINE
              </Txt>
              <Txt role="bodySemi" size={20} color="#fff">
                Sat 6 Sep
              </Txt>
              <Txt role="mono" size={11} color="rgba(255,255,255,0.85)">
                08:00
              </Txt>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Txt role="displayBold" size={42} tracking={-1.6} lh={44} color="#fff">
                12
              </Txt>
              <Txt role="mono" size={9.5} tracking={1.8} color="rgba(255,255,255,0.85)">
                DAYS
              </Txt>
            </View>
          </InkPanel>

          <MinutesStepper
            title="A night, at most"
            minutes={minutes}
            onChange={setMinutes}
            note="Sundays off by default. The deadline never moves; minutes and scope do."
          />
        </View>
      ) : null}
    </PageScreen>
  );
}

/** A topic kind as a photo tile. Chosen gets a jade ring and a check. */
function KindTile({ kind, selected, onPress }: { kind: string; selected: boolean; onPress: () => void }) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={({ pressed }) => ({
        width: '47.8%',
        height: 150,
        borderRadius: Radius.md,
        overflow: 'hidden',
        borderWidth: selected ? 3 : 0,
        borderColor: p.ink,
        backgroundColor: p.fold,
        opacity: pressed ? 0.92 : 1,
      })}>
      <Image source={COVERS[KIND_COVER[kind]]} contentFit="cover" style={{ position: 'absolute', width: '100%', height: '100%' }} />
      <LinearGradient
        colors={['rgba(10,25,22,0)', 'rgba(10,25,22,0.72)']}
        locations={[0.35, 1]}
        style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
      />
      <View style={{ flex: 1, padding: 14, justifyContent: 'space-between' }}>
        <View style={{ alignItems: 'flex-end' }}>
          {selected ? (
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: p.ink,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Icon name="check" size={16} color={p.onInk} stroke={2.4} />
            </View>
          ) : null}
        </View>
        <Txt role="display" size={16} color="#fff">
          {kind}
        </Txt>
      </View>
    </Pressable>
  );
}
