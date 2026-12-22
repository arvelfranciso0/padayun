import { router } from 'expo-router';
import { View } from 'react-native';

import { Header, PageScreen, PrimaryButton, StatTile, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { CHANGES } from '@/data/fixtures';
import { usePalette } from '@/hooks/use-theme';

/**
 * The change list is a scheduler output. It is rendered from what the server
 * returned — never computed on the device.
 */
export default function Adapted() {
  const p = usePalette();

  const tagColor = (tag: string) => (tag === 'PUSHED' ? p.dim : p.ink);

  return (
    <PageScreen
      header={
        <Header
          title="Plan updated"
          subtitle="22:14 · after session 1"
          backIcon="close"
          onBack={() => router.replace('/')}
          rightIcon="calendar"
          onRight={() => router.replace({ pathname: '/topic/[id]/plan', params: { id: 'bio101' } })}
        />
      }
      footer={<PrimaryButton label="Got it" onPress={() => router.replace('/')} />}
      contentStyle={{ gap: 20 }}>
      <View style={{ paddingHorizontal: 22, gap: 6 }}>
        <Txt role="display" size={29} tracking={-1}>
          Three things moved
        </Txt>
        <Txt size={15} lh={22} color={p.dim}>
          You marked neurons shaky twice. The exam date stays where it is.
        </Txt>
      </View>

      <View style={{ paddingHorizontal: 20, gap: 10 }}>
        {CHANGES.map((ch) => (
          <View
            key={ch.tag}
            style={{
              borderRadius: Radius.md,
              backgroundColor: p.card,
              borderWidth: 1,
              borderColor: p.line,
              padding: 16,
              gap: 6,
            }}>
            <View
              style={{
                alignSelf: 'flex-start',
                borderRadius: 999,
                backgroundColor: ch.tag === 'PUSHED' ? p.line : p.soft,
                paddingVertical: 4,
                paddingHorizontal: 10,
              }}>
              <Txt role="mono" size={10} tracking={1.2} color={tagColor(ch.tag)}>
                {ch.tag}
              </Txt>
            </View>
            <Txt role="bodySemi" size={15.5} lh={21}>
              {ch.what}
            </Txt>
            <Txt size={13.5} lh={19} color={p.dim}>
              {ch.why}
            </Txt>
          </View>
        ))}
      </View>

      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile value="44 min" label="A night, was 40" />
        <StatTile value="12" label="Days to exam" />
        <StatTile value="On track" label="All 8 systems fit" filled />
      </View>
    </PageScreen>
  );
}
