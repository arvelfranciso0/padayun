import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  Card,
  Header,
  Icon,
  Meter,
  MinutesStepper,
  PageScreen,
  PrimaryButton,
  SectionHead,
  StatTile,
  Thumb,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { SECTIONS, hm, neededMinutes, topicById } from '@/data/fixtures';
import { artForSection } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

export default function Analysis() {
  const p = usePalette();
  const { id } = useLocalSearchParams<{ id: string }>();
  const topic = topicById(id);
  const [dropped, setDropped] = useState<string[]>([]);
  const [minutes, setMinutes] = useState(40);

  const needed = neededMinutes(dropped);
  const recommended = Math.round(needed / 12);
  const heaviest = Math.max(...SECTIONS.map((s) => parseInt(s[2], 10)));
  const kept = SECTIONS.length - dropped.length;

  const toggle = (name: string) =>
    setDropped((d) => (d.includes(name) ? d.filter((x) => x !== name) : [...d, name]));

  return (
    <PageScreen
      header={<Header title="What we found" subtitle="3 files read · 62 pages" onBack={() => goBack({ pathname: '/topic/[id]/materials', params: { id: topic.id } })} />}
      footer={
        <PrimaryButton
          label="Build my plan"
          onPress={() => router.push({ pathname: '/topic/[id]/plan', params: { id: topic.id } })}
        />
      }>
      <Txt size={15} lh={22} color={p.dim} style={{ paddingHorizontal: 22 }}>
        Remove anything that won&apos;t be on the exam. The plan is built from what is left.
      </Txt>

      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile value={hm(needed)} label="Work, incl. review" filled />
        <StatTile value="12" label="Days available" />
        <StatTile value={`${recommended} min`} label="Suggested a night" />
      </View>

      <View style={{ gap: 12 }}>
        <SectionHead title="Sections" meta={`${kept} of ${SECTIONS.length} kept`} />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {SECTIONS.map(([name, concepts, est]) => {
            const gone = dropped.includes(name);

            return (
              <Card
                key={name}
                style={{
                  borderRadius: Radius.sm,
                  padding: 8,
                  paddingRight: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                  opacity: gone ? 0.5 : 1,
                }}>
                <Thumb source={artForSection(name)} width={58} height={48} radius={12} />
                <View style={{ flex: 1, gap: 6 }}>
                  <Txt
                    role="bodySemi"
                    size={14.5}
                    style={gone ? { textDecorationLine: 'line-through' } : undefined}>
                    {name}
                  </Txt>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: `${(parseInt(est, 10) / heaviest) * 45}%` }}>
                      <Meter value={1} height={4} />
                    </View>
                    <Txt role="mono" size={10} color={p.dim}>
                      {`${est} · ${concepts} concepts`}
                    </Txt>
                  </View>
                </View>

                <Pressable
                  onPress={() => toggle(name)}
                  accessibilityRole="button"
                  accessibilityLabel={gone ? `Restore ${name}` : `Remove ${name}`}
                  hitSlop={6}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: gone ? p.soft : 'transparent',
                    borderWidth: gone ? 0 : 1,
                    borderColor: p.line,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Icon name={gone ? 'plus' : 'close'} size={16} color={gone ? p.ink : p.dim} />
                </Pressable>
              </Card>
            );
          })}
        </View>
      </View>

      <View style={{ paddingHorizontal: 20 }}>
        <MinutesStepper
          variant="inline"
          title="Minutes a night"
          minutes={minutes}
          onChange={setMinutes}
          note={`${recommended} suggested, includes spaced review`}
        />
      </View>
    </PageScreen>
  );
}
