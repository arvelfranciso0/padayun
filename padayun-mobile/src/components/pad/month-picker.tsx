import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';
import {
  type CalendarDate,
  calendarDate,
  daysInMonth,
  longDay,
  monthTitle,
  parts,
  today,
  weekday,
} from '@/lib/calendar-date';

import { Card, Txt } from './base';
import { StepKey } from './controls';

const DOWS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * Picks one day between `min` and `max`, a month at a time. Monday first, like
 * the Calendar tab. Days outside the range are shown but can't be chosen.
 */
export function MonthPicker({
  value,
  onChange,
  min,
  max,
}: {
  value: CalendarDate | null;
  onChange: (date: CalendarDate) => void;
  min: CalendarDate;
  max: CalendarDate;
}) {
  const p = usePalette();
  const start = parts(value ?? min);
  const [shown, setShown] = useState({ year: start.year, month: start.month });
  const now = today();

  const first = parts(min);
  const last = parts(max);
  const canGoBack = shown.year > first.year || (shown.year === first.year && shown.month > first.month);
  const canGoOn = shown.year < last.year || (shown.year === last.year && shown.month < last.month);
  const move = (delta: number) =>
    setShown(({ year, month }) => {
      const index = year * 12 + (month - 1) + delta;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });

  // Blank cells before the 1st, so it lands under its weekday (Monday = column 0).
  const lead = (weekday(calendarDate(shown.year, shown.month, 1)) + 6) % 7;
  const days = Array.from({ length: daysInMonth(shown.year, shown.month) }, (_, i) =>
    calendarDate(shown.year, shown.month, i + 1),
  );
  const cells: (CalendarDate | null)[] = [...Array<null>(lead).fill(null), ...days];

  return (
    <Card style={{ borderRadius: Radius.lg, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <StepKey icon="back" size={34} label="Previous month" onPress={() => move(-1)} disabled={!canGoBack} />
        <Txt role="bodySemi" size={15} accessibilityRole="header">
          {monthTitle(shown.year, shown.month)}
        </Txt>
        <StepKey icon="forward" size={34} label="Next month" onPress={() => move(1)} disabled={!canGoOn} />
      </View>

      <View style={{ flexDirection: 'row' }}>
        {DOWS.map((d, i) => (
          <Txt key={i} role="mono" size={10.5} color={p.dim} style={{ width: `${100 / 7}%`, textAlign: 'center' }}>
            {d}
          </Txt>
        ))}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 }}>
        {cells.map((date, i) => {
          if (!date) return <View key={`lead-${i}`} style={{ width: `${100 / 7}%`, height: 40 }} />;

          const disabled = date < min || date > max;
          const selected = date === value;
          const isToday = date === now;

          return (
            <View key={date} style={{ width: `${100 / 7}%`, height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Pressable
                onPress={disabled ? undefined : () => onChange(date)}
                accessibilityRole="button"
                accessibilityLabel={`${longDay(date)} ${parts(date).year}${isToday ? ', today' : ''}`}
                accessibilityState={{ selected, disabled }}
                hitSlop={2}
                style={({ pressed }) => ({
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: selected ? p.ink : pressed && !disabled ? p.soft : 'transparent',
                  borderWidth: isToday && !selected ? 1.5 : 0,
                  borderColor: p.text,
                  opacity: disabled ? 0.35 : 1,
                })}>
                <Txt role="mono" size={13} color={selected ? p.onInk : disabled ? p.dim : p.text}>
                  {parts(date).day}
                </Txt>
              </Pressable>
            </View>
          );
        })}
      </View>
    </Card>
  );
}
