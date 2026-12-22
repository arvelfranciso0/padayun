import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import {
  CoverCard,
  EmptyState,
  GlassPill,
  IconButton,
  PageScreen,
  PageTitle,
  SectionHead,
  SessionCard,
  Txt,
} from '@/components/pad';
import { EMPTY_STATES, SESSIONS_CALM } from '@/data/fixtures';
import { SECTION_ART } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';

/** Tonight's sessions, in order. The first one is the hero; the rest queue under it. */
export default function Tonight() {
  const p = usePalette();
  const { empty } = useLocalSearchParams<{ empty?: string }>();

  const sessions = SESSIONS_CALM;
  const [first, ...rest] = sessions;
  const total = sessions.reduce((sum, s) => sum + parseInt(s.min, 10), 0);

  const openSession = (n: number) =>
    router.push({ pathname: '/session/[id]', params: { id: String(n) } });

  if (empty === '1') {
    return (
      <PageScreen tabInset scroll={false} contentStyle={{ justifyContent: 'center' }}>
        <EmptyState {...EMPTY_STATES.today} onPress={() => router.setParams({ empty: '0' })} />
      </PageScreen>
    );
  }

  return (
    <PageScreen tabInset contentStyle={{ paddingTop: 8 }}>
      <PageTitle
        title="Tonight"
        subtitle={`Tuesday 26 August · ${total} min · ${sessions.length} sessions`}
        right={
          <IconButton
            name="calendar"
            onPress={() => router.push('/calendar')}
            accessibilityLabel="Calendar"
          />
        }
      />

      <View style={{ paddingHorizontal: 20 }}>
        <CoverCard
          source={SECTION_ART[first.art]}
          height={330}
          kicker={`Up next · ${first.type}`}
          title={first.title}
          cta={`Begin session ${first.n}`}
          onPress={() => openSession(first.n)}
          badge={
            <GlassPill>
              <Txt role="mono" size={11} color="#fff">
                {first.min}
              </Txt>
            </GlassPill>
          }
          meta={
            <Txt role="mono" size={11} color="rgba(255,255,255,0.85)">
              {first.src}
            </Txt>
          }
        />
      </View>

      <View style={{ gap: 12 }}>
        <SectionHead title="After that" meta={`${rest.length} more`} />
        <View style={{ paddingHorizontal: 20, gap: 10 }}>
          {rest.map((s) => (
            <SessionCard key={s.n} session={s} variant="row" onPress={() => openSession(s.n)} />
          ))}
        </View>
      </View>

      <Txt size={13} color={p.dim} style={{ textAlign: 'center', paddingHorizontal: 40 }}>
        Then you are done for today. Padayon.
      </Txt>
    </PageScreen>
  );
}
