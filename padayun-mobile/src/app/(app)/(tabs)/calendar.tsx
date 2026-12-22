import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Card, DayCell, IconButton, LoadError, PageScreen, PageTitle, ProgressRing, Txt } from '@/components/pad';
import { Radius } from '@/constants/theme';
import { type ApiCalendarDay, type ApiDeadline, useCalendar } from '@/data/plans';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { addDays, type CalendarDate, calendarDate, longDay, monthTitle, parts, today, weekday } from '@/lib/calendar-date';

const DOWS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** The six weeks shown for a month: Monday on or before the 1st, for 42 days. */
function gridOf(year: number, month: number): CalendarDate[] {
  const first = calendarDate(year, month, 1);
  const start = addDays(first, -((weekday(first) + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/**
 * Workload, not appointments: each day's sweep is the minutes planned
 * across every topic, never a time slot. Deadlines are the coral days.
 */
/** "Thursday 24 December, 42 minutes", or "…, a deadline". */
function dayLabel(date: CalendarDate, minutes: number, deadline: boolean): string {
  const facts = [deadline ? 'a deadline' : null, minutes ? `${minutes} minutes` : null].filter(Boolean);
  return facts.length ? `${longDay(date)}, ${facts.join(', ')}` : longDay(date);
}

export default function Calendar() {
  const p = usePalette();
  const now = today();
  const [month, setMonth] = useState(() => ({ year: parts(now).year, month: parts(now).month }));
  const [selected, setSelected] = useState<CalendarDate>(now);

  const grid = gridOf(month.year, month.month);
  const calendar = useCalendar(grid[0]!, grid.at(-1)!);
  const byDate = new Map<CalendarDate, ApiCalendarDay[]>();
  for (const d of calendar.data?.days ?? []) byDate.set(d.date, [...(byDate.get(d.date) ?? []), d]);
  const deadlines = new Map<CalendarDate, ApiDeadline[]>();
  for (const d of calendar.data?.deadlines ?? []) deadlines.set(d.date, [...(deadlines.get(d.date) ?? []), d]);
  const minutesOn = (date: CalendarDate) => (byDate.get(date) ?? []).reduce((sum, d) => sum + d.minutes, 0);

  const step = (by: number) => {
    const m = month.month - 1 + by;
    setMonth({ year: month.year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 + 1 });
  };

  return (
    <PageScreen tabInset contentStyle={{ paddingTop: 8, gap: 18 }}>
      <PageTitle
        title="Calendar"
        subtitle={`${monthTitle(month.year, month.month)} · workload, not appointments`}
        right={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <IconButton name="back" onPress={() => step(-1)} accessibilityLabel="Previous month" />
            <IconButton name="forward" onPress={() => step(1)} accessibilityLabel="Next month" />
          </View>
        }
      />

      {calendar.isError ? <LoadError message={errorMessage(calendar.error)} onRetry={() => calendar.refetch()} /> : null}

      <View>
        <View style={{ paddingHorizontal: 18, flexDirection: 'row', marginBottom: 8 }}>
          {DOWS.map((d, i) => (
            <Txt key={`${d}-${i}`} role="mono" size={9.5} tracking={1} color={p.dim} style={{ flex: 1, textAlign: 'center' }}>
              {d}
            </Txt>
          ))}
        </View>

        <View style={{ paddingHorizontal: 18, flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, justifyContent: 'space-between' }}>
          {grid.map((date) => {
            const minutes = minutesOn(date);
            const state = deadlines.has(date) ? 'exam' : date < now ? 'past' : minutes ? 'planned' : 'off';
            return (
              <View key={date} style={{ width: `${100 / 7}%`, alignItems: 'center' }}>
                <DayCell
                  num={parts(date).day}
                  minutes={minutes}
                  state={state}
                  selected={selected === date}
                  today={date === now}
                  faded={parts(date).month !== month.month}
                  label={dayLabel(date, minutes, state === 'exam')}
                  onPress={() => setSelected(date)}
                />
              </View>
            );
          })}
        </View>
      </View>

      <DayDetail date={selected} now={now} topics={byDate.get(selected) ?? []} deadlines={deadlines.get(selected) ?? []} />
    </PageScreen>
  );
}

/** The day picked: each topic's minutes that night, and any deadline on it. */
function DayDetail({
  date,
  now,
  topics,
  deadlines,
}: {
  date: CalendarDate;
  now: CalendarDate;
  topics: ApiCalendarDay[];
  deadlines: ApiDeadline[];
}) {
  const p = usePalette();
  const minutes = topics.reduce((sum, t) => sum + t.minutes, 0);
  const sessions = topics.reduce((sum, t) => sum + t.sessions, 0);
  const summary = minutes
    ? `${minutes} min · ${sessions === 1 ? '1 session' : `${sessions} sessions`}`
    : deadlines.length
      ? 'No study planned: it’s the day itself.'
      : date < now
        ? 'Nothing was planned.'
        : 'Nothing planned. A night off.';

  return (
    <Card style={{ marginHorizontal: 20, borderRadius: Radius.xl, padding: 20, gap: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Txt role="display" size={19} tracking={-0.5}>
            {date === now ? `Today · ${longDay(date)}` : longDay(date)}
          </Txt>
          <Txt size={13.5} lh={19} color={p.dim}>
            {summary}
          </Txt>
        </View>
        <ProgressRing value={minutes / 70} size={56} stroke={6} track={p.soft}>
          <Txt role="mono" size={10.5}>
            {minutes ? `${minutes}m` : '—'}
          </Txt>
        </ProgressRing>
      </View>

      {deadlines.length || topics.length ? <View style={{ height: 1, backgroundColor: p.line }} /> : null}

      {deadlines.map((d) => (
        <Pressable
          key={`deadline-${d.topicId}`}
          onPress={() => router.push({ pathname: '/topic/[id]', params: { id: d.topicId } })}
          accessibilityRole="link"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.flare }} />
          <Txt role="bodySemi" size={14} numberOfLines={1} style={{ flex: 1 }}>
            {d.name}
          </Txt>
          <Txt role="mono" size={10.5} color={p.flare}>
            deadline
          </Txt>
        </Pressable>
      ))}
      {topics.map((t) => (
        <Pressable
          key={t.topicId}
          onPress={() => router.push({ pathname: '/topic/[id]/plan', params: { id: t.topicId } })}
          accessibilityRole="link"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.ink }} />
          <Txt size={14} numberOfLines={1} style={{ flex: 1 }}>
            {t.name}
          </Txt>
          <Txt role="mono" size={10.5} color={p.dim}>
            {`${t.minutes} min`}
          </Txt>
        </Pressable>
      ))}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 10 }}>
        {[
          { label: 'planned', bg: p.soft, bd: p.soft },
          { label: 'deadline', bg: p.flare, bd: p.flare },
        ].map((l) => (
          <View key={l.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: l.bg, borderWidth: 1, borderColor: l.bd }} />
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
  );
}
