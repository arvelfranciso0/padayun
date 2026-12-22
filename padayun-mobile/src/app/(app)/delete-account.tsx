import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, View } from 'react-native';

import { Card, Header, Icon, PageScreen, PrimaryButton, Txt, type IconName } from '@/components/pad';
import { AuthField, AuthIntro } from '@/components/pad/auth-screen';
import { clearProfileEdits, useProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage } from '@/lib/auth-errors';
import { goBack } from '@/lib/navigation';
import { forgetOtherTonights } from '@/data/tonight';
import { forgetOtherUsers } from '@/lib/picked-files';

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
 * `deleteUser({ password })` deletes the account, its sessions and its topics
 * (the server cascades). When materials land, the server must also purge their
 * blobs and Files-API objects (CLAUDE.md §6), and this must clear the local
 * materials cache (§8d) before leaving.
 *
 * Once the account is gone the signed-in screens close, so the goodbye lives
 * in the signed-out group (account-deleted).
 */
export default function DeleteAccount() {
  const p = usePalette();
  const profile = useProfile();

  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const remove = async () => {
    if (!password || busy) return;
    setBusy(true);
    setFailure(null);
    const error = await attempt(() => authClient.deleteUser({ password }));
    if (error) {
      setBusy(false);
      setFailure(authMessage(error));
      return;
    }
    clearProfileEdits();
    // The server has removed every uploaded file; this removes the ones only on this phone.
    await forgetOtherUsers(undefined);
    await forgetOtherTonights(undefined);
    // `replace`, so back can't return to a form for an account that's gone.
    router.replace('/account-deleted');
    // The server has already ended the session; this clears the copy on the phone.
    void attempt(() => authClient.signOut());
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={<Header title="Delete account" subtitle={profile.email} onBack={() => goBack('/account')} />}
        footer={
          <PrimaryButton
            label={busy ? 'Deleting…' : password ? 'Delete my account' : 'Enter your password to continue'}
            disabled={!password || busy}
            tone="plain"
            onPress={remove}
          />
        }
        contentStyle={{ paddingHorizontal: 22, paddingTop: 8, gap: 22 }}>
        <AuthIntro icon="trash" title="Delete your account?" body="This can’t be undone. Here is everything that goes with it." />

        <Card style={{ paddingVertical: 6, paddingHorizontal: 4 }}>
          <Loss icon="book" text="Every topic, with its plan and deadline" />
          <Loss icon="file" text="Your files on this phone, and any sent for analysis" />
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
          onChangeText={(text) => {
            setPassword(text);
            setFailure(null);
          }}
          error={failure ?? undefined}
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
