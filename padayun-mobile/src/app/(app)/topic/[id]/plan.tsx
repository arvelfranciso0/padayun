import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import {
  AccordionCard,
  Card,
  DetailLine,
  Header,
  Icon,
  Meter,
  PageScreen,
  PillTabs,
  PrimaryButton,
  SectionHead,
  StatTile,
  Thumb,
  Txt,
} from '@/components/pad';
import { Radius, SessionTypeColor } from '@/constants/theme';
import { FILES, PLAN_NIGHTS, SECTIONS, hm, neededMinutes, topicById } from '@/data/fixtures';
import { SECTION_ART, artForSection } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

const TABS = ['Night by night', 'Sections', 'Details'] as const;
type Tab = (typeof TABS)[number];

export default function Plan() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const topic = topicById(id);
  const [tab, setTab] = useState<Tab>('Night by night');

  return (
    <PageScreen
      header={
        <Header
          title={topic.title}
          subtitle={topic.span}
          onBack={() => goBack({ pathname: '/topic/[id]', params: { id: topic.id } })}
          rightIcon="calendar"
          onRight={() => router.push('/calendar')}
        />
      }
      footer={<PrimaryButton label="Start tonight" onPress={() => router.push('/tonight')} />}
      contentStyle={{ gap: 18 }}>
      <PillTabs items={TABS} value={tab} onChange={setTab} />
      {tab === 'Night by night' ? <Nights /> : null}
      {tab === 'Sections' ? <Sections /> : null}
      {tab === 'Details' ? <Details /> : null}
    </PageScreen>
  );
}

function Nights() {
  const p = usePalette();
  const nights = PLAN_NIGHTS.filter((n) => n.min > 0).length;
  const minutes = PLAN_NIGHTS.reduce((sum, n) => sum + n.min, 0);

  return (
    <>
      <SectionHead title={`${nights} nights to the exam`} meta={hm(minutes)} />

      <View style={{ gap: 10 }}>
        {PLAN_NIGHTS.map((night, i) => {
          if (night.min === 0) {
            return (
              <AccordionCard
                key={night.d}
                tone="rest"
                kicker={`${night.d} · Rest`}
                title="You marked Sundays off"
              />
            );
          }

          const [lead, ...others] = night.sessions;
          const heavy = night.w === 'Heaviest';

          return (
            <AccordionCard
              key={night.d}
              initiallyOpen={i === 0}
              source={night.art ? SECTION_ART[night.art] : undefined}
              kicker={`${night.w ? `${night.w} · ` : ''}${night.d} · ${night.min} min`}
              kickerColor={night.w === 'Tonight' || heavy ? p.ink : undefined}
              title={others.length ? `${lead.title} +${others.length}` : lead.title}>
              <Meter value={night.min / 70} height={4} />
              {night.sessions.map((s) => (
                <DetailLine
                  key={s.title}
                  label={s.type}
                  labelColor={p[SessionTypeColor[s.type]]}
                  text={s.title}
                  aside={`${s.min} min`}
                />
              ))}
            </AccordionCard>
          );
        })}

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
              Deadline · 08:00
            </Txt>
            <Txt role="bodySemi" size={15} color="#fff">
              Sat 6 Sep · exam
            </Txt>
          </View>
        </View>
      </View>
    </>
  );
}

function Sections() {
  const p = usePalette();
  const total = SECTIONS.reduce((sum, s) => sum + parseInt(s[2], 10), 0);
  const heaviest = Math.max(...SECTIONS.map((s) => parseInt(s[2], 10)));

  return (
    <>
      <SectionHead title={`${SECTIONS.length} sections`} meta={`${hm(total)} before review`} />
      <View style={{ paddingHorizontal: 20, gap: 8 }}>
        {SECTIONS.map(([name, concepts, est]) => (
          <Card
            key={name}
            style={{ borderRadius: Radius.sm, padding: 8, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Thumb source={artForSection(name)} width={64} height={52} radius={12} />
            <View style={{ flex: 1, gap: 6 }}>
              <Txt role="bodySemi" size={14.5}>
                {name}
              </Txt>
              <Meter value={parseInt(est, 10) / heaviest} height={4} />
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              <Txt role="mono" size={11}>
                {est}
              </Txt>
              <Txt role="mono" size={10} color={p.dim}>
                {`${concepts} concepts`}
              </Txt>
            </View>
          </Card>
        ))}
      </View>
    </>
  );
}

function Details() {
  const p = usePalette();
  const needed = neededMinutes([]);
  const ready = FILES.filter((f) => f.st === 'ready' || f.st === 'mapping');

  return (
    <>
      <View style={{ paddingHorizontal: 20, flexDirection: 'row', gap: 10 }}>
        <StatTile value={hm(needed)} label="Work, incl. review" filled />
        <StatTile value="12" label="Days left" />
        <StatTile value="40 min" label="A night" />
      </View>

      <View style={{ gap: 10 }}>
        <SectionHead
          title="Built from"
          link="Materials"
          onLink={() => router.push({ pathname: '/topic/[id]/materials', params: { id: 'bio101' } })}
        />
        <View style={{ paddingHorizontal: 20, gap: 8 }}>
          {ready.map((f) => (
            <Card
              key={f.name}
              style={{ borderRadius: Radius.sm, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Icon name="file" color={p.ink} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt size={14} numberOfLines={1}>
                  {f.name}
                </Txt>
                <Txt role="mono" size={10.5} color={p.dim}>
                  {f.meta}
                </Txt>
              </View>
            </Card>
          ))}
        </View>
      </View>

      <Pressable
        onPress={() => router.push('/wont-fit')}
        style={{
          marginHorizontal: 20,
          borderRadius: Radius.sm,
          borderWidth: 1,
          borderColor: p.line,
          padding: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt role="bodySemi" size={14}>
            Fewer evenings than planned?
          </Txt>
          <Txt size={12.5} lh={18} color={p.dim}>
            See what changes. The exam date never does.
          </Txt>
        </View>
        <Icon name="forward" size={18} color={p.dim} />
      </Pressable>
    </>
  );
}
