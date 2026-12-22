import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Platform, View } from 'react-native';

import {
  Card,
  Header,
  Icon,
  LogoBloom,
  PageScreen,
  SettingsGroup,
  SettingsRow,
  Txt,
  type IconName,
} from '@/components/pad';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

const VERSION = Constants.expoConfig?.version ?? '1.0.0';
const PLATFORM = { ios: 'iOS', android: 'Android', web: 'Web' }[Platform.OS as string] ?? Platform.OS;

/** The product principles (CLAUDE.md §2), stated as promises the app keeps. */
const PROMISES: { icon: IconName; title: string; body: string }[] = [
  {
    icon: 'calendar',
    title: 'Your deadline never moves',
    body: 'When a night slips, the plan trades minutes a night or scope. Never the date.',
  },
  {
    icon: 'clock',
    title: 'Workload, not appointments',
    body: 'The calendar shows how heavy each night is, not a timetable to keep.',
  },
  {
    icon: 'book',
    title: 'Built only from your material',
    body: 'Every concept card cites the pages it came from.',
  },
  {
    icon: 'shield',
    title: 'Honest when it won’t fit',
    body: 'If the plan can’t make it, it says so and shows what each option costs.',
  },
];

/** About: what the app is, what its name means, and what it promises. */
export default function About() {
  const p = usePalette();

  return (
    <PageScreen header={<Header title="About" onBack={() => goBack('/account')} />} contentStyle={{ gap: 26 }}>
      <View style={{ alignItems: 'center', gap: 14, paddingHorizontal: 22, paddingTop: 4 }}>
        <LogoBloom size={112} />
        <View style={{ alignItems: 'center', gap: 6 }}>
          <Txt role="display" size={30} tracking={-1} accessibilityRole="header">
            Padayon
          </Txt>
          <Txt size={15} lh={21} color={p.dim} style={{ textAlign: 'center', maxWidth: 280 }}>
            Study plans that keep up with your deadline.
          </Txt>
        </View>
        <Txt role="mono" size={10.5} color={p.dim}>
          {`VERSION ${VERSION} · ${PLATFORM.toUpperCase()}`}
        </Txt>
      </View>

      <Card style={{ marginHorizontal: 20, padding: 20, gap: 8 }}>
        <Txt role="bodySemi" size={14.5}>
          The name
        </Txt>
        <Txt size={14} lh={21} color={p.dim}>
          <Txt size={14} lh={21} role="bodySemi" color={p.text}>
            Padayon
          </Txt>
          {' is Cebuano for keep going. It’s what the app tells you when a plan gets hard: '}
          <Txt size={14} lh={21} role="bodySemi" color={p.text}>
            Padayon lang.
          </Txt>
        </Txt>
      </Card>

      <View style={{ gap: 14, paddingHorizontal: 22 }}>
        <Txt role="display" size={19} tracking={-0.4} accessibilityRole="header">
          What it promises
        </Txt>
        {PROMISES.map((item) => (
          <View key={item.title} style={{ flexDirection: 'row', gap: 14 }}>
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 19,
                backgroundColor: p.soft,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Icon name={item.icon} size={19} color={p.ink} />
            </View>
            <View style={{ flex: 1, gap: 3, paddingTop: 1 }}>
              <Txt role="bodySemi" size={14.5}>
                {item.title}
              </Txt>
              <Txt size={13.5} lh={19} color={p.dim}>
                {item.body}
              </Txt>
            </View>
          </View>
        ))}
      </View>

      <SettingsGroup title="More">
        <SettingsRow icon="help" label="Help & support" chevron onPress={() => router.push('/help')} />
        <SettingsRow
          icon="file"
          label="Privacy & terms"
          chevron
          onPress={() => router.push({ pathname: '/legal', params: { doc: 'privacy' } })}
        />
      </SettingsGroup>
    </PageScreen>
  );
}
