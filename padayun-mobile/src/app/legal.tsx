import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Card, Header, PageScreen, PillTabs, Rise, Txt } from '@/components/pad';
import { LEGAL_REVIEWED, LEGAL_UPDATED, PRIVACY, TERMS, type LegalBlock } from '@/data/legal';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

const TABS = ['Privacy', 'Terms'] as const;
type Tab = (typeof TABS)[number];

/**
 * Privacy policy and terms on one screen, switched by tabs. Outside the authed
 * group on purpose: signup links here before anyone has an account.
 * `?doc=terms` opens on Terms.
 */
export default function Legal() {
  const p = usePalette();
  const params = useLocalSearchParams<{ doc?: string }>();
  const [tab, setTab] = useState<Tab>(params.doc === 'terms' ? 'Terms' : 'Privacy');
  const doc = tab === 'Privacy' ? PRIVACY : TERMS;

  return (
    <PageScreen header={<Header title="Privacy & terms" onBack={() => goBack('/')} />} contentStyle={{ gap: 22 }}>
      <PillTabs items={TABS} value={tab} onChange={setTab} />

      <Rise key={tab} style={{ gap: 22, paddingHorizontal: 22 }}>
        <View style={{ gap: 6 }}>
          <Txt role="display" size={26} tracking={-0.8} accessibilityRole="header">
            {doc.title}
          </Txt>
          <Txt role="mono" size={10.5} color={p.dim}>
            {`UPDATED ${LEGAL_UPDATED.toUpperCase()}${LEGAL_REVIEWED ? '' : ' · DRAFT, PENDING LEGAL REVIEW'}`}
          </Txt>
        </View>

        <Card style={{ padding: 18, gap: 10 }}>
          <Txt role="bodySemi" size={14.5}>
            The short version
          </Txt>
          <Bullets items={doc.short} />
        </Card>

        {doc.sections.map((section) => (
          <View key={section.heading} style={{ gap: 8 }}>
            <Txt role="display" size={17} tracking={-0.3} accessibilityRole="header">
              {section.heading}
            </Txt>
            {section.blocks.map((block, i) => (
              <Block key={i} block={block} />
            ))}
          </View>
        ))}
      </Rise>
    </PageScreen>
  );
}

function Block({ block }: { block: LegalBlock }) {
  const p = usePalette();

  if (typeof block === 'string') {
    return (
      <Txt size={14} lh={21} color={p.dim}>
        {block}
      </Txt>
    );
  }
  return <Bullets items={block.bullets} />;
}

function Bullets({ items }: { items: string[] }) {
  const p = usePalette();

  return (
    <View style={{ gap: 8 }}>
      {items.map((item) => (
        <View key={item} style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.ink, marginTop: 8 }} />
          <Txt size={14} lh={21} color={p.dim} style={{ flex: 1 }}>
            {item}
          </Txt>
        </View>
      ))}
    </View>
  );
}
