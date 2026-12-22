import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';

import {
  Card,
  EmptyState,
  Header,
  Icon,
  PageScreen,
  PrimaryButton,
  ProgressRing,
  SectionHead,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { EMPTY_STATES, FILES, SOURCES, type MaterialState } from '@/data/fixtures';
import { useTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

/** Every file's state is visible, because that is how the privacy promise is kept. */
const STATE_META: Record<MaterialState, { tag: string; pct: number }> = {
  ready: { tag: 'Ready', pct: 100 },
  mapping: { tag: 'Mapping', pct: 72 },
  reading: { tag: 'Reading', pct: 34 },
  queued: { tag: 'Queued', pct: 0 },
  failed: { tag: 'Failed', pct: 100 },
};

export default function Materials() {
  const p = usePalette();
  const { id, empty } = useLocalSearchParams<{ id: string; empty?: string }>();
  const title = useTopic(id).data?.name ?? '';
  // Uploads arrive in milestone 5, so every topic is at its zero state for
  // now. `?empty=0` still shows the design's sample list, as its reference.
  const zero = empty !== '0';

  const stateColor = (st: MaterialState) =>
    st === 'failed' ? p.flare : st === 'ready' || st === 'mapping' ? p.ink : p.dim;

  const header = (
    <Header title="Add materials" subtitle={title} onBack={() => goBack({ pathname: '/topic/[id]', params: { id } })} />
  );

  if (zero) {
    return (
      <PageScreen header={header} scroll={false} contentStyle={{ justifyContent: 'center' }}>
        <EmptyState
          {...EMPTY_STATES.materials}
          kicker={title}
          body="Upload a handout, slides, or a photo of your notes. Uploading opens in the next update; your topic and its deadline are saved."
          cta="Uploads open soon"
          disabled
        />
      </PageScreen>
    );
  }

  return (
    <PageScreen
      header={header}
      footer={
        <PrimaryButton
          label="Analyse 4 files"
          onPress={() => router.push({ pathname: '/topic/[id]/analysis', params: { id } })}
        />
      }>
      <View style={{ gap: 12 }}>
        <SectionHead title="Add from" />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 10, paddingHorizontal: 20, paddingVertical: 4 }}>
          {SOURCES.map((s) => (
            <Pressable
              key={s.label}
              style={({ pressed }) => ({
                width: 92,
                height: 96,
                borderRadius: Radius.sm,
                backgroundColor: p.card,
                borderWidth: 1,
                borderColor: p.line,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 9,
                opacity: pressed ? 0.8 : 1,
              })}>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: p.soft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Icon name={s.icon} size={20} color={p.ink} />
              </View>
              <Txt role="bodyMedium" size={12.5}>
                {s.label}
              </Txt>
            </Pressable>
          ))}
        </ScrollView>
        <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 22 }}>
          Picking a file keeps it on this phone. Nothing leaves until you tap Analyse.
        </Txt>
      </View>

      <View style={{ gap: 12 }}>
        <SectionHead title="On this topic" meta={`${FILES.length} files`} />
        <View style={{ paddingHorizontal: 20, gap: 10 }}>
          {FILES.map((f) => {
            const meta = STATE_META[f.st];
            const tint = stateColor(f.st);
            const failed = f.st === 'failed';

            return (
              <Card
                key={f.name}
                style={{
                  borderRadius: Radius.md,
                  padding: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                  backgroundColor: failed ? p.flareSoft : p.card,
                }}>
                <ProgressRing value={meta.pct / 100} size={48} stroke={5} color={tint}>
                  {failed ? (
                    <Txt role="displayBold" size={15} color={tint}>
                      !
                    </Txt>
                  ) : (
                    <Txt role="mono" size={10} color={tint}>
                      {`${meta.pct}%`}
                    </Txt>
                  )}
                </ProgressRing>

                <View style={{ flex: 1, gap: 3 }}>
                  <Txt role="bodySemi" size={14} numberOfLines={1}>
                    {f.name}
                  </Txt>
                  <Txt role="mono" size={10.5} color={tint}>
                    {`${meta.tag} · ${f.meta}`}
                  </Txt>
                  {f.fix ? (
                    <Txt size={13} lh={18}>
                      {f.fix}
                    </Txt>
                  ) : null}
                </View>

                {failed ? (
                  <Pressable
                    style={{
                      borderRadius: 999,
                      backgroundColor: p.flare,
                      paddingVertical: 8,
                      paddingHorizontal: 14,
                    }}>
                    <Txt role="bodySemi" size={12.5} color="#fff">
                      Fix
                    </Txt>
                  </Pressable>
                ) : null}
              </Card>
            );
          })}

          <Pressable
            onPress={() => router.replace('/')}
            style={{
              borderRadius: Radius.md,
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: p.line,
              padding: 16,
              alignItems: 'center',
            }}>
            <Txt size={13.5} color={p.dim}>
              I don&apos;t have materials yet
            </Txt>
          </Pressable>
        </View>
      </View>
    </PageScreen>
  );
}
