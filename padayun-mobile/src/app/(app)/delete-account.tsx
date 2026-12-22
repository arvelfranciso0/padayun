import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Linking, Platform, Pressable, View } from 'react-native';

import { Card, Header, Icon, PageScreen, PrimaryButton, Rise, Txt, type IconName } from '@/components/pad';
import { AuthField, AuthIntro } from '@/components/pad/auth-screen';
import { FILES, TOPICS } from '@/data/fixtures';
import { useProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

const STORE =
  Platform.OS === 'ios'
    ? { name: 'the App Store', url: 'https://apps.apple.com/account/subscriptions' }
    : Platform.OS === 'android'
      ? { name: 'Google Play', url: 'https://play.google.com/store/account/subscriptions' }
      : null;

/**
 * Delete account. States exactly what goes, says plainly that the store
 * subscription is not cancelled by this, and asks for the password once.
 *
 * Static build: any password deletes. With Better Auth this is
 * `deleteUser({ password })`; the server's hook must purge material blobs and
 * any Files-API objects (CLAUDE.md §6), and the app must clear its local
 * materials cache and query cache (§8d) before leaving for signup.
 */
export default function DeleteAccount() {
  const p = usePalette();
  const profile = useProfile();

  const [password, setPassword] = useState('');
  const [deleted, setDeleted] = useState(false);

  const sent = FILES.filter((f) => f.st !== 'failed').length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // Once deleted there is no account to go back to: block Android back too.
  useEffect(() => {
    if (!deleted) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [deleted]);

  const remove = () => {
    if (password) setDeleted(true);
  };

  if (deleted) {
    return (
      <PageScreen
        header={<Header title="Account deleted" />}
        footer={<PrimaryButton label="Back to sign up" onPress={() => router.replace('/signup')} />}
        contentStyle={{ paddingHorizontal: 22, paddingTop: 48 }}>
        <Stack.Screen options={{ gestureEnabled: false }} />
        <Rise>
          <AuthIntro
            icon="check"
            title="Your account is gone"
            body="Everything listed is deleted from our servers and this phone. Good luck with the deadline. Padayon lang."
          />
        </Rise>
      </PageScreen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={<Header title="Delete account" subtitle={profile.email} onBack={() => goBack('/account')} />}
        footer={
          <PrimaryButton
            label={password ? 'Delete my account' : 'Enter your password to continue'}
            disabled={!password}
            tone="plain"
            onPress={remove}
          />
        }
        contentStyle={{ paddingHorizontal: 22, paddingTop: 8, gap: 22 }}>
        <AuthIntro icon="trash" title="Delete your account?" body="This can’t be undone. Here is everything that goes with it." />

        <Card style={{ paddingVertical: 6, paddingHorizontal: 4 }}>
          <Loss icon="book" text={`${plural(TOPICS.length, 'topic')}, with their plans and deadlines`} />
          <Loss icon="file" text={`${plural(FILES.length, 'file')} on this phone, and the ${sent} sent for analysis`} />
          <Loss icon="check" text="Every session, confidence rating and weak area" />
          <Loss icon="key" text="Your profile, photo and sign-ins" last />
        </Card>

        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 6 }}>
          <Icon name="clock" size={20} color={p.ink} />
          <View style={{ flex: 1, gap: 6 }}>
            <Txt size={13.5} lh={19}>
              {`Plus is billed by ${STORE?.name ?? 'your app store'}. Deleting your account doesn’t cancel it, so cancel it there first or you’ll still be charged.`}
            </Txt>
            {STORE ? (
              <Pressable onPress={() => Linking.openURL(STORE.url)} hitSlop={8} accessibilityRole="link">
                <Txt role="bodySemi" size={13.5} color={p.ink}>
                  Manage subscription
                </Txt>
              </Pressable>
            ) : null}
          </View>
        </View>

        <AuthField
          label="Password"
          value={password}
          onChangeText={setPassword}
          secret
          placeholder="Enter your password to confirm"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={remove}
        />
      </PageScreen>
    </KeyboardAvoidingView>
  );
}

/** One thing that will be deleted. */
function Loss({ icon, text, last }: { icon: IconName; text: string; last?: boolean }) {
  const p = usePalette();

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 11,
        paddingHorizontal: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: p.line,
      }}>
      <Icon name={icon} size={18} color={p.dim} />
      <Txt size={13.5} lh={19} style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  );
}
