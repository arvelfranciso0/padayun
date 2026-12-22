import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import {
  Card,
  DayCell,
  IconButton,
  PageScreen,
  PageTitle,
  ProgressRing,
  Txt,
} from '@/components/pad';
import { Radius } from '@/constants/theme';
import { MIN_BY, MISSED_DAYS } from '@/data/fixtures';
import { usePalette } from '@/hooks/use-theme';

const GRID_START = new Date(2026, 6, 27);
const TODAY_KEY = '7-26';
const EXAM_KEY = '8-6';
const DOWS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Workload, not appointments — the sweep angle is minutes, never a time slot. */
export default function Calendar() {
  const p = usePalette();
  const [selected, setSelected] = useState('7-28');

  const cells = useMemo(() => {
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(2026, 6, GRID_START.getDate() + i);
      const key = `${d.getMonth()}-${d.getDate()}`;
      const min = MIN_BY[key] ?? 0;
      const today = key === TODAY_KEY;
      const exam = key === EXAM_KEY;
      const missed = MISSED_DAYS.includes(key);
      const past = d < new Date(2026, 7, 26) && !today;

      const state = exam
        ? ('exam' as const)
        : missed
          ? ('missed' as const)
          : past
            ? ('past' as const)
            : min
              ? ('planned' as const)
              : ('off' as const);

      return { key, num: d.getDate(), min, state, today, faded: d.getMonth() === 6 };
    });
  }, []);

  const detail = useMemo(() => {
    const cell = cells.find((c) => c.key === selected);
    if (!cell) return { title: 'Pick a day', body: 'Sweep weight is minutes scheduled.', min: 0 };

    const month = ['Jul', 'Aug', 'Sep'][Number(cell.key.split('-')[0]) - 6];
    return cell.min
      ? {
          title: `${month} ${cell.num}`,
          body: '2 sessions · heaviest is a 26 min learn block.',
          min: cell.min,
        }
      : {
          title: `${month} ${cell.num}`,
          body: 'Marked off. The plan routes around it.',
          min: 0,
        };
  }, [cells, selected]);

  return (
    <PageScreen tabInset contentStyle={{ paddingTop: 8, gap: 18 }}>
      <PageTitle
        title="Calendar"
        subtitle="Aug — Sep 2026 · workload, not appointments"
        right={<IconButton name="moon" onPress={() => router.push('/tonight')} accessibilityLabel="Tonight" />}
      />

      <View>
        <View style={{ paddingHorizontal: 18, flexDirection: 'row', marginBottom: 8 }}>
          {DOWS.map((d, i) => (
            <Txt
              key={`${d}-${i}`}
              role="mono"
              size={9.5}
              tracking={1}
              color={p.dim}
              style={{ flex: 1, textAlign: 'center' }}>
              {d}
            </Txt>
          ))}
        </View>

        <View
          style={{
            paddingHorizontal: 18,
            flexDirection: 'row',
            flexWrap: 'wrap',
            rowGap: 6,
            justifyContent: 'space-between',
          }}>
          {cells.map((c) => (
            <View key={c.key} style={{ width: `${100 / 7}%`, alignItems: 'center' }}>
              <DayCell
                num={c.num}
                minutes={c.min}
                state={c.state}
                selected={selected === c.key}
                today={c.today}
                faded={c.faded}
                onPress={() => setSelected(c.key)}
              />
            </View>
          ))}
        </View>
      </View>

      <Card style={{ marginHorizontal: 20, borderRadius: Radius.xl, padding: 20, gap: 16 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}>
          <View style={{ flex: 1, gap: 3 }}>
            <Txt role="display" size={19} tracking={-0.5}>
              {detail.title}
            </Txt>
            <Txt size={13.5} lh={19} color={p.dim}>
              {detail.body}
            </Txt>
          </View>
          <ProgressRing value={detail.min / 70} size={56} stroke={6} track={p.soft}>
            <Txt role="mono" size={10.5}>
              {detail.min ? `${detail.min}m` : '—'}
            </Txt>
          </ProgressRing>
        </View>

        <View style={{ height: 1, backgroundColor: p.line }} />

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 10 }}>
          {[
            { label: 'done', bg: p.ink, bd: p.ink },
            { label: 'missed', bg: 'transparent', bd: p.flare },
            { label: 'planned', bg: p.soft, bd: p.soft },
            { label: 'exam', bg: p.flare, bd: p.flare },
          ].map((l) => (
            <View key={l.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: l.bg,
                  borderWidth: 1,
                  borderColor: l.bd,
                }}
              />
              <Txt role="mono" size={10} color={p.dim}>
                {l.label}
              </Txt>
            </View>
          ))}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <ProgressRing value={0.55} size={10} stroke={5} />
            <Txt role="mono" size={10} color={p.dim}>
              sweep = minutes
            </Txt>
          </View>
        </View>
      </Card>
    </PageScreen>
  );
}
