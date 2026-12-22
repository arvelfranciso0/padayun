import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';

import { Header, Icon, PageScreen, SettingsGroup, SettingsRow, Txt } from '@/components/pad';
import { SUPPORT_EMAIL } from '@/constants/support';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

const VERSION = Constants.expoConfig?.version ?? '1.0.0';
const PLATFORM = { ios: 'iOS', android: 'Android', web: 'Web' }[Platform.OS as string] ?? Platform.OS;

type Faq = { q: string; a: string | { label: string; effect: string }[] };

/** Answers restate the product's own rules, so they can't drift into promises it doesn't keep. */
const FAQS: Faq[] = [
  {
    q: 'How does the plan decide tonight’s work?',
    a: 'It adds up the minutes each section needs, plus a quarter more for review, and spreads that over the nights left before your deadline. Rest days are skipped. You can change minutes a night in 5-minute steps, from 10 to 120.',
  },
  {
    q: 'What happens if I miss a night?',
    a: 'Nothing is dropped. The missed work is carried to your next study night, so that night grows, and Home tells you. Your deadline never moves.',
  },
  {
    q: 'What do the confidence ratings do?',
    a: [
      { label: 'Lost me', effect: 'relearn it tomorrow' },
      { label: 'Shaky', effect: 'extra practice' },
      { label: 'Getting it', effect: 'review in 3 days' },
      { label: 'Solid', effect: 'review in 6 days' },
    ],
  },
  {
    q: 'Why does it say my plan won’t fit?',
    a: 'Because the work needs more time than the nights you have. You get two options with their costs stated: study more minutes a night, or cut sections and see what that risks. Neither moves your deadline.',
  },
  {
    q: 'Who can see my study materials?',
    a: 'Your materials stay on your device unless you ask for them to be analysed. Adding a file and sending it for analysis are separate steps, and Account shows how many files are in each state. Deleting a file removes it from your phone and from our servers.',
  },
  {
    q: 'A file says it couldn’t be read',
    a: 'The file shows what to do. Usually that means retaking a photo in better light or typing the notes in. For a link that needs a login, download the page and upload the file instead.',
  },
  {
    q: 'How do I cancel Plus?',
    a: 'Plus is billed by the App Store or Google Play, so you cancel it there, in your store’s subscription settings. Deleting your Padayon account doesn’t cancel it.',
  },
];

/**
 * Help & support: quick answers first, then a way to write to a person.
 * Mail opens the user's own mail app; nothing is sent from here.
 */
export default function Help() {
  const p = usePalette();
  const [mailFailed, setMailFailed] = useState(false);

  const mail = async (subject: string, body: string) => {
    const footer = `\n\n—\nPadayon ${VERSION} · ${PLATFORM} ${Platform.Version ?? ''}`.trimEnd();
    const url = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body + footer)}`;
    try {
      await Linking.openURL(url);
      setMailFailed(false);
    } catch {
      setMailFailed(true);
    }
  };

  return (
    <PageScreen header={<Header title="Help & support" onBack={() => goBack('/account')} />} contentStyle={{ gap: 24 }}>
      <SettingsGroup title="Quick answers" inset={16}>
        {FAQS.map((faq) => (
          <Question key={faq.q} faq={faq} />
        ))}
      </SettingsGroup>

      <SettingsGroup title="Still stuck?">
        <SettingsRow
          icon="text"
          label="Email support"
          value="Opens your mail app"
          chevron
          onPress={() => mail('Padayon help', '')}
        />
        <SettingsRow
          icon="help"
          label="Report a problem"
          value="What happened, and on which screen"
          chevron
          onPress={() => mail('Problem report', 'What happened:\n\nWhat I expected:\n\nWhich screen:\n')}
        />
      </SettingsGroup>

      {mailFailed ? (
        <View style={{ paddingHorizontal: 22, gap: 4, marginTop: -10 }}>
          <Txt size={12.5} lh={18} color={p.flare} accessibilityLiveRegion="polite">
            No mail app opened. Write to us from any email account instead:
          </Txt>
          <Txt role="bodySemi" size={13.5} selectable>
            {SUPPORT_EMAIL}
          </Txt>
        </View>
      ) : null}

      <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 22, marginTop: mailFailed ? -8 : -12 }}>
        We never need your study materials to help. Describe the problem, and we’ll ask if we need more.
      </Txt>

      <SettingsGroup title="Legal">
        <SettingsRow
          icon="shield"
          label="Privacy policy"
          value="What we collect, and what we never do"
          chevron
          onPress={() => router.push({ pathname: '/legal', params: { doc: 'privacy' } })}
        />
        <SettingsRow
          icon="file"
          label="Terms of use"
          value="Plans, billing and your materials"
          chevron
          onPress={() => router.push({ pathname: '/legal', params: { doc: 'terms' } })}
        />
      </SettingsGroup>

      <Txt role="mono" size={10.5} color={p.dim} style={{ textAlign: 'center' }}>
        {`PADAYON ${VERSION} · ${PLATFORM.toUpperCase()}`}
      </Txt>
    </PageScreen>
  );
}

/** One question; tap to open the answer in place. */
function Question({ faq }: { faq: Faq }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);

  return (
    <View>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          paddingVertical: 14,
          paddingHorizontal: 16,
          opacity: pressed ? 0.75 : 1,
        })}>
        <Txt role="bodySemi" size={14.5} lh={20} style={{ flex: 1 }}>
          {faq.q}
        </Txt>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={p.dim} />
      </Pressable>

      {open ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, marginTop: -4 }}>
          {typeof faq.a === 'string' ? (
            <Txt size={13.5} lh={20} color={p.dim}>
              {faq.a}
            </Txt>
          ) : (
            <View style={{ gap: 8 }}>
              {faq.a.map((row) => (
                <View key={row.label} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                  <Txt role="mono" size={11} color={p.ink} style={{ width: 86 }}>
                    {row.label.toUpperCase()}
                  </Txt>
                  <Txt size={13.5} lh={20} color={p.dim} style={{ flex: 1 }}>
                    {row.effect}
                  </Txt>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}
