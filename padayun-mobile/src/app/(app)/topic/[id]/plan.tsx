import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import {
  AccordionCard,
  Card,
  DetailLine,
  EmptyState,
  Header,
  Icon,
  LoadError,
  Loading,
  Meter,
  PageScreen,
  PillTabs,
  PrimaryButton,
  SectionHead,
  StatTile,
  Thumb,
  Txt,
  WontFitNote,
} from '@/components/pad';
import { Radius, SessionTypeColor } from '@/constants/theme';
import { hoursMinutes } from '@/data/analysis';
import { artForSection } from '@/data/images';
import {
  type ApiPlan,
  type ApiPlanSession,
  partLabel,
  type PlanNight,
  planNights,
  SESSION_LABEL,
  sessionTitle,
  useBuildPlan,
  usePlan,
} from '@/data/plans';
import { filesLabel, type TopicView, useTopic, viewTopic } from '@/data/topics';
import { usePalette } from '@/hooks/use-theme';
import { errorMessage } from '@/lib/api';
import { dayRange, shortDay, today, weekday, weekdayPlural } from '@/lib/calendar-date';
import { goBack } from '@/lib/navigation';

const TABS = ['Night by night', 'Sections', 'Details'] as const;
type Tab = (typeof TABS)[number];

/** Plan overview: the nights the scheduler built, from today to the eve of the deadline. */
export default function Plan() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const topic = useTopic(id);
  const plan = usePlan(id);
  const back = () => goBack({ pathname: '/topic/[id]', params: { id } });

  if (topic.isError || plan.isError) {
    return (
      <PageScreen header={<Header title="Plan" onBack={back} />}>
        <LoadError
          message={errorMessage(topic.error ?? plan.error)}
          onRetry={() => {
            void topic.refetch();
            void plan.refetch();
          }}
        />
      </PageScreen>
    );
  }
  if (!topic.data || plan.data === undefined) {
    return (
      <PageScreen header={<Header title="Plan" onBack={back} />}>
        <Loading label="Loading the plan" />
      </PageScreen>
    );
  }

  const view = viewTopic(topic.data);
  if (plan.data === null) {
    return (
      <PageScreen header={<Header title={view.title} onBack={back} />}>
        <EmptyState
          kicker="No plan yet"
          head="Nothing planned for this topic yet"
          body="The plan is built from the sections found in your files. Keep the ones you’ll be tested on, then build it."
          cta="See what we found"
          onPress={() => router.replace({ pathname: '/topic/[id]/analysis', params: { id } })}
        />
      </PageScreen>
    );
  }

  return <PlanScreen topic={view} deadline={topic.data.deadline} plan={plan.data} onBack={back} />;
}

function PlanScreen({ topic, deadline, plan, onBack }: { topic: TopicView; deadline: string; plan: ApiPlan; onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('Night by night');
  const build = useBuildPlan(topic.id);
  const openWontFit = () => router.push({ pathname: '/wont-fit', params: { topic: topic.id } });

  return (
    <PageScreen
      header={
        <Header
          title={topic.title}
          subtitle={dayRange(plan.startsOn, deadline)}
          onBack={onBack}
          rightIcon="calendar"
          onRight={() => router.push('/calendar')}
        />
      }
      footer={
        plan.stale ? (
          <PrimaryButton
            label={build.isPending ? 'Rebuilding your plan…' : 'Rebuild my plan'}
            disabled={build.isPending}
            onPress={() => build.mutate()}
          />
        ) : plan.shortBy > 0 ? (
          <PrimaryButton label="See the two options" onPress={openWontFit} />
        ) : (
          <PrimaryButton label="See it on the calendar" onPress={() => router.push('/calendar')} />
        )
      }
      contentStyle={{ gap: 18 }}>
      {plan.stale ? <StaleNote error={build.isError ? errorMessage(build.error) : undefined} /> : null}
      {!plan.stale && plan.shortBy > 0 ? <WontFitNote short={hoursMinutes(plan.shortBy)} onPress={openWontFit} /> : null}
      <PillTabs items={TABS} value={tab} onChange={setTab} />
      {tab === 'Night by night' ? <Nights topic={topic} deadline={deadline} plan={plan} /> : null}
      {tab === 'Sections' ? <Sections plan={plan} /> : null}
      {tab === 'Details' ? <Details topic={topic} plan={plan} /> : null}
    </PageScreen>
  );
}

/** The plan still stands, but was built from settings the student has since changed. */
function StaleNote({ error }: { error?: string }) {
  const p = usePalette();
  return (
    <View style={{ marginHorizontal: 20, borderRadius: Radius.sm, backgroundColor: p.soft, padding: 14, gap: 4 }}>
      <Txt role="bodySemi" size={14}>
        This plan is out of date
      </Txt>
      <Txt size={13} lh={19} color={p.dim}>
        Your minutes, rest days or sections have changed since it was built. Rebuild it to plan with what&apos;s there now.
      </Txt>
      {error ? (
        <Txt size={13} lh={18} color={p.flare} accessibilityRole="alert">
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

/** Nights from today on, rest days and free runs folded in, then the deadline. */
function Nights({ topic, deadline, plan }: { topic: TopicView; deadline: string; plan: ApiPlan }) {
  const p = usePalette();
  const now = today();
  const ahead = planNights(plan, deadline).filter((n) => n.date >= now);
  const study = ahead.filter((n) => n.kind === 'study');
  const heaviest = Math.max(plan.minutesPerNight, ...study.map((n) => n.minutes));
  const left = study.reduce((sum, n) => sum + n.minutes, 0);

  return (
    <>
      <SectionHead
        title={study.length === 1 ? '1 planned night' : `${study.length} planned nights`}
        meta={hoursMinutes(left)}
      />

      <View style={{ gap: 10 }}>
        {study.length === 0 ? (
          <Txt size={14} lh={21} color={p.dim} style={{ paddingHorizontal: 22 }}>
            Every night of this plan is behind you. Padayon lang.
          </Txt>
        ) : null}
        {foldFree(ahead).map((item, i) =>
          item.kind === 'free' ? (
            <AccordionCard
              key={item.from}
              tone="rest"
              kicker={`${dayRange(item.from, item.to)} · Free`}
              title="Nothing planned: the work fits in the nights before"
            />
          ) : item.night.kind === 'rest' ? (
            <AccordionCard
              key={item.night.date}
              tone="rest"
              kicker={`${shortDay(item.night.date)} · Rest`}
              title={`You marked ${weekdayPlural(weekday(item.night.date))} off`}
            />
          ) : (
            <StudyNight
              key={item.night.date}
              night={item.night}
              heaviest={heaviest}
              tonight={item.night.date === now}
              isHeaviest={item.night.minutes === heaviest && heaviest > plan.minutesPerNight}
              open={i === 0}
            />
          ),
        )}

        <View
          style={{
            marginHorizontal: 20,
            borderRadius: Radius.md,
            backgroundColor: p.flare,
            padding: 10,
            paddingRight: 18,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
          }}>
          <View
            style={{
              width: 86,
              height: 64,
              borderRadius: 14,
              backgroundColor: 'rgba(255,255,255,0.18)',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Icon name="flame" size={24} color="#fff" />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Txt role="mono" size={10.5} color="rgba(255,255,255,0.88)">
              Deadline · it doesn’t move
            </Txt>
            <Txt role="bodySemi" size={15} color="#fff">
              {`${topic.when} · ${topic.kindLabel.toLowerCase()}`}
            </Txt>
          </View>
        </View>
      </View>
    </>
  );
}

function StudyNight({
  night,
  heaviest,
  tonight,
  isHeaviest,
  open,
}: {
  night: PlanNight;
  heaviest: number;
  tonight: boolean;
  isHeaviest: boolean;
  open: boolean;
}) {
  const p = usePalette();
  const [lead, ...others] = night.sessions as [ApiPlanSession, ...ApiPlanSession[]];
  const fact = tonight ? 'Tonight · ' : isHeaviest ? 'Heaviest · ' : '';

  return (
    <AccordionCard
      initiallyOpen={open}
      source={artForSection(lead.section.title)}
      kicker={`${fact}${shortDay(night.date)} · ${night.minutes} min`}
      kickerColor={tonight || isHeaviest ? p.ink : undefined}
      title={others.length ? `${sessionTitle(lead)} +${others.length}` : sessionTitle(lead)}>
      <Meter value={night.minutes / heaviest} height={4} />
      {night.sessions.map((s) => (
        <DetailLine
          key={s.id}
          label={SESSION_LABEL[s.type]}
          labelColor={p[SessionTypeColor[SESSION_LABEL[s.type]]]}
          text={[sessionTitle(s), partLabel(s)].filter(Boolean).join(' · ')}
          aside={s.completedOn ? `${s.minutes} min · done` : `${s.minutes} min`}
        />
      ))}
    </AccordionCard>
  );
}

type Folded = { kind: 'night'; night: PlanNight } | { kind: 'free'; from: string; to: string };

/** Runs of free nights as one card, so a plan that finishes early doesn't list a week of nothing. */
function foldFree(nights: PlanNight[]): Folded[] {
  const out: Folded[] = [];
  for (const night of nights) {
    const last = out.at(-1);
    if (night.kind === 'free' && last?.kind === 'free') last.to = night.date;
    else if (night.kind === 'free') out.push({ kind: 'free', from: night.date, to: night.date });
    else out.push({ kind: 'night', night });
  }
  return out;
}

/** Each kept section, in reading order: its planned minutes, review included, and the night it starts. */
function Sections({ plan }: { plan: ApiPlan }) {
  const p = usePalette();
  const sections = new Map<string, { title: string; minutes: number; starts: string; concepts: Set<string> }>();
  for (const s of plan.sessions) {
    const entry = sections.get(s.section.id) ?? { title: s.section.title, minutes: 0, starts: s.on, concepts: new Set() };
    entry.minutes += s.minutes;
    for (const c of s.concepts) entry.concepts.add(c.id);
    sections.set(s.section.id, entry);
  }
  const rows = [...sections.entries()];
  const heaviest = Math.max(...rows.map(([, s]) => s.minutes));

  return (
    <>
      <SectionHead title={rows.length === 1 ? '1 section' : `${rows.length} sections`} meta={`${hoursMinutes(plan.neededMinutes)} with review`} />
      <View style={{ paddingHorizontal: 20, gap: 8 }}>
        {rows.map(([id, s]) => (
          <Card
            key={id}
            style={{ borderRadius: Radius.sm, padding: 8, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Thumb source={artForSection(s.title)} width={64} height={52} radius={12} />
            <View style={{ flex: 1, gap: 6 }}>
              <Txt role="bodySemi" size={14.5} numberOfLines={2}>
                {s.title}
              </Txt>
              <Meter value={s.minutes / heaviest} height={4} />
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              <Txt role="mono" size={11}>
                {`${s.minutes} min`}
              </Txt>
              <Txt role="mono" size={10} color={p.dim}>
                {`from ${shortDay(s.starts)}`}
              </Txt>
            </View>
          </Card>
        ))}
      </View>
    </>
  );
}

function Details({ topic, plan }: { topic: TopicView; plan: ApiPlan }) {
  const p = usePalette();
  const nights = new Set(plan.sessions.map((s) => s.on)).size;
  const files = [...new Set(plan.sessions.map((s) => s.section.fileName).filter((f): f is string => !!f))];

  return (
    <>
      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile value={hoursMinutes(plan.neededMinutes)} label="Work, incl. review" filled />
        <StatTile value={String(nights)} label={nights === 1 ? 'Night planned' : 'Nights planned'} />
        <StatTile value={`${plan.minutesPerNight} min`} label="A night" />
      </View>

      <View style={{ gap: 10 }}>
        <SectionHead
          title={`Built from ${filesLabel(files.length)}`}
          link="Materials"
          onLink={() => router.push({ pathname: '/topic/[id]/materials', params: { id: topic.id } })}
        />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {files.map((name) => (
            <Card key={name} style={{ borderRadius: Radius.sm, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Icon name="file" color={p.ink} />
              <Txt size={14} numberOfLines={1} style={{ flex: 1 }}>
                {name}
              </Txt>
            </Card>
          ))}
        </View>
      </View>

      <Txt size={13} lh={19} color={p.dim} style={{ paddingHorizontal: 22 }}>
        {`Built ${shortDay(today(new Date(plan.builtAt)))}. Each section is learned, then reviewed three days later. Change the minutes or sections on What we found, and rebuild.`}
      </Txt>
    </>
  );
}
