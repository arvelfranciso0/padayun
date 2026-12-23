import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import {
  Card,
  EmptyState,
  Header,
  Icon,
  InkPanel,
  Kicker,
  MinutesStepper,
  MonthPicker,
  PageScreen,
  PrimaryButton,
  Txt,
} from '@/components/pad';
import { Elevation, Radius, Type } from '@/constants/theme';
import { COVERS, KIND_COVER } from '@/data/images';
import { atLimit, isQuotaError, useSubscription } from '@/data/subscription';
import {
  isUsableName,
  KIND_LABEL,
  latestDeadline,
  TOPIC_KINDS,
  TOPIC_NAME_MAX,
  type TopicKind,
  useCreateTopic,
} from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { type CalendarDate, daysBetween, shortDay, today } from '@/lib/calendar-date';
import { goBack } from '@/lib/navigation';

const TITLES = ['What is this for?', 'What is it called?', 'When is it, and how long a night?'];

/**
 * The 3-step wizard is one route: the step is local state, not a destination.
 * On Free with its one topic already in use, the student is told before the
 * wizard starts, not after three steps (CLAUDE.md §7: never a surprise).
 */
export default function Create() {
  const sub = useSubscription();
  if (atLimit(sub.data, 'topics')) return <TopicLimit />;
  return <Wizard />;
}

function TopicLimit() {
  return (
    <PageScreen header={<Header title="New topic" onBack={() => goBack('/')} />}>
      <EmptyState
        kicker="On the free plan"
        head="Free covers one topic at a time."
        body="You have one already. Delete it once its deadline is done, or go Plus to plan every deadline at once."
        cta="See Plus"
        onPress={() => router.push({ pathname: '/subscribe', params: { reason: 'topics' } })}
      />
    </PageScreen>
  );
}

function Wizard() {
  const p = usePalette();
  const [step, setStep] = useState(1);
  const [kind, setKind] = useState<TopicKind>('exam');
  const [name, setName] = useState('');
  const [deadline, setDeadline] = useState<CalendarDate | null>(null);
  const [minutes, setMinutes] = useState(40);
  const create = useCreateTopic();

  const now = today();
  const nameOk = isUsableName(name);

  const back = () => (step === 1 ? goBack('/') : setStep(step - 1));

  const submit = () => {
    if (!deadline || create.isPending) return;
    create.mutate(
      { kind, name: name.trim(), deadline, minutesPerNight: minutes },
      {
        // Replace, so back from materials doesn't land in a wizard for a topic that now exists.
        onSuccess: (topic) => router.replace({ pathname: '/topic/[id]/materials', params: { id: topic.id } }),
        // Another device took the free topic meanwhile: the paywall says what that means.
        onError: (err) => {
          if (isQuotaError(err)) router.push({ pathname: '/subscribe', params: { reason: 'topics' } });
        },
      },
    );
  };

  const footer =
    step === 1 ? (
      <PrimaryButton label="Continue" onPress={() => setStep(2)} />
    ) : step === 2 ? (
      <PrimaryButton
        label={nameOk ? 'Continue' : 'Name it to continue'}
        disabled={!nameOk}
        onPress={() => setStep(3)}
      />
    ) : (
      <View style={{ gap: 10 }}>
        {create.isError ? (
          <Txt size={13.5} lh={19} color={p.flare} accessibilityRole="alert" style={{ paddingHorizontal: 6 }}>
            {errorMessage(create.error)}
          </Txt>
        ) : null}
        <PrimaryButton
          label={!deadline ? 'Pick the deadline' : create.isPending ? 'Saving…' : 'Add materials'}
          disabled={!deadline || create.isPending}
          onPress={submit}
        />
      </View>
    );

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
      footer={footer}
      contentStyle={{ paddingHorizontal: 20, gap: 20 }}>
      <Txt role="display" size={29} lh={34} tracking={-1}>
        {TITLES[step - 1]}
      </Txt>

      {step === 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {TOPIC_KINDS.map((k) => (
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
            <Kicker size={9.5}>{`${KIND_LABEL[kind]} title`}</Kicker>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Human Body Systems"
              placeholderTextColor={p.dim}
              maxLength={TOPIC_NAME_MAX}
              autoFocus
              autoCapitalize="words"
              returnKeyType="next"
              onSubmitEditing={() => nameOk && setStep(3)}
              accessibilityLabel={`${KIND_LABEL[kind]} title`}
              selectionColor={p.ink}
              style={{ fontFamily: Type.bodyMedium, fontSize: 22, letterSpacing: -0.5, color: p.text, padding: 0 }}
            />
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
            <View style={{ gap: 3, flex: 1 }}>
              <Txt role="mono" size={10} tracking={1.2} color="rgba(255,255,255,0.85)">
                DEADLINE
              </Txt>
              <Txt role="bodySemi" size={20} color="#fff">
                {deadline ? shortDay(deadline, now) : 'Pick a day below'}
              </Txt>
              <Txt role="mono" size={11} color="rgba(255,255,255,0.85)">
                It never moves
              </Txt>
            </View>
            <View style={{ alignItems: 'center' }}>
              <Txt role="displayBold" size={42} tracking={-1.6} lh={44} color="#fff">
                {deadline ? daysBetween(now, deadline) : '–'}
              </Txt>
              <Txt role="mono" size={9.5} tracking={1.8} color="rgba(255,255,255,0.85)">
                {deadline && daysBetween(now, deadline) === 1 ? 'DAY' : 'DAYS'}
              </Txt>
            </View>
          </InkPanel>

          <MonthPicker value={deadline} onChange={setDeadline} min={now} max={latestDeadline(now)} />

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
function KindTile({ kind, selected, onPress }: { kind: TopicKind; selected: boolean; onPress: () => void }) {
  const p = usePalette();
  const label = KIND_LABEL[kind];

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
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
      <Image source={COVERS[KIND_COVER[label]!]} contentFit="cover" style={{ position: 'absolute', width: '100%', height: '100%' }} />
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
          {label}
        </Txt>
      </View>
    </Pressable>
  );
}
