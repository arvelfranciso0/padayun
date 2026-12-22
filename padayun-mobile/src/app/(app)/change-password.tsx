import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Switch, View } from 'react-native';

import { Card, Header, PageScreen, PrimaryButton, Rise, Txt } from '@/components/pad';
import {
  AuthField,
  AuthIntro,
  Check,
  PASSWORD_RULES,
  type TextInputHandle,
} from '@/components/pad/auth-screen';
import { useProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage } from '@/lib/auth-errors';
import { goBack } from '@/lib/navigation';

type Field = 'current' | 'next' | 'confirm';

/**
 * Change password from Account, for someone who knows their current one.
 * Forgetting it routes to the emailed-code reset instead.
 *
 * A wrong current password comes back as an error on that field. With "Log out
 * other devices" on, the server ends every other session and gives this phone
 * a fresh one, so it stays signed in.
 */
export default function ChangePassword() {
  const p = usePalette();
  const { email } = useProfile();

  const [values, setValues] = useState<Record<Field, string>>({ current: '', next: '', confirm: '' });
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [logOutOthers, setLogOutOthers] = useState(true);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The server's answer: on the current-password field when that's what was wrong, else under the form. */
  const [failure, setFailure] = useState<{ field?: Field; text: string } | null>(null);

  const nextRef = useRef<TextInputHandle>(null);
  const confirmRef = useRef<TextInputHandle>(null);

  const set = (field: Field) => (text: string) => {
    setValues((v) => ({ ...v, [field]: text }));
    setFailure(null);
  };
  const blur = (field: Field) => () => setTouched((t) => ({ ...t, [field]: true }));

  const differs = values.next.length > 0 && values.next !== values.current;
  const errors: Partial<Record<Field, string>> = {};
  if (!values.current) errors.current = 'Enter your current password.';
  if (!PASSWORD_RULES.every((r) => r.test(values.next))) errors.next = 'Your new password needs the rules below.';
  else if (!differs) errors.next = 'Pick something different from your current password.';
  if (!values.confirm) errors.confirm = 'Type your new password again.';
  else if (values.confirm !== values.next) errors.confirm = 'Passwords don’t match.';

  const shown = (field: Field) =>
    (submitted || touched[field] ? errors[field] : undefined) ??
    (failure?.field === field ? failure.text : undefined);
  const valid = Object.keys(errors).length === 0;

  const submit = async () => {
    setSubmitted(true);
    if (!valid || busy) return;
    setBusy(true);
    setFailure(null);
    const error = await attempt(() =>
      authClient.changePassword({
        currentPassword: values.current,
        newPassword: values.next,
        revokeOtherSessions: logOutOthers,
      }),
    );
    setBusy(false);
    if (error) {
      setFailure({ field: error.code === 'INVALID_PASSWORD' ? 'current' : undefined, text: authMessage(error) });
      return;
    }
    setDone(true);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={<Header title="Change password" subtitle={email} onBack={() => goBack('/account')} />}
        footer={
          done ? (
            <PrimaryButton label="Back to account" onPress={() => goBack('/account')} />
          ) : (
            <PrimaryButton label={busy ? 'Updating…' : 'Update password'} disabled={busy} onPress={submit} />
          )
        }
        contentStyle={{ paddingHorizontal: 22, paddingTop: 8 }}>
        {done ? (
          <Rise style={{ paddingTop: 40 }}>
            <AuthIntro
              icon="check"
              title="Password changed"
              body={
                logOutOthers
                  ? 'Your other devices were logged out. This phone stays signed in.'
                  : 'You stay signed in on this phone and your other devices.'
              }
            />
          </Rise>
        ) : (
          <View style={{ gap: 11 }}>
            <AuthField
              label="Current password"
              value={values.current}
              onChangeText={set('current')}
              onBlur={blur('current')}
              error={shown('current')}
              secret
              placeholder="Your password now"
              autoComplete="current-password"
              textContentType="password"
              autoFocus
              returnKeyType="next"
              onSubmitEditing={() => nextRef.current?.focus()}
              submitBehavior="submit"
            />
            <Pressable
              onPress={() => router.push({ pathname: '/forgot-password', params: { email } })}
              hitSlop={10}
              accessibilityRole="link"
              style={{ alignSelf: 'flex-end', paddingHorizontal: 6 }}>
              <Txt role="bodySemi" size={13} color={p.ink}>
                Forgot it? Reset by email
              </Txt>
            </Pressable>

            <AuthField
              ref={nextRef}
              label="New password"
              value={values.next}
              onChangeText={set('next')}
              onBlur={blur('next')}
              error={shown('next')}
              secret
              placeholder="Create a password"
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="next"
              onSubmitEditing={() => confirmRef.current?.focus()}
              submitBehavior="submit"
            />
            <View style={{ gap: 6, paddingHorizontal: 6 }}>
              {PASSWORD_RULES.map((rule) => (
                <Check key={rule.id} ok={rule.test(values.next)} label={rule.label} />
              ))}
              <Check ok={differs} label="Different from your current one" />
            </View>

            <AuthField
              ref={confirmRef}
              label="Confirm new password"
              value={values.confirm}
              onChangeText={set('confirm')}
              onBlur={blur('confirm')}
              error={shown('confirm')}
              secret
              placeholder="Type it again"
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
            {values.confirm ? (
              <View style={{ paddingHorizontal: 6 }}>
                <Check ok={values.confirm === values.next && values.next.length > 0} label="Both passwords match" />
              </View>
            ) : null}

            <Card
              style={{
                marginTop: 10,
                paddingVertical: 14,
                paddingHorizontal: 18,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
              }}>
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Txt role="bodySemi" size={14.5}>
                  Log out other devices
                </Txt>
                <Txt size={12.5} lh={17} color={p.dim}>
                  Anywhere else signed in to your account will need the new password.
                </Txt>
              </View>
              <Switch
                value={logOutOthers}
                onValueChange={setLogOutOthers}
                trackColor={{ true: p.ink, false: p.line }}
                ios_backgroundColor={p.line}
                accessibilityLabel="Log out other devices"
              />
            </Card>

            {submitted && !valid ? (
              <Txt size={13} color={p.flare} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 6 }}>
                Check the fields marked above.
              </Txt>
            ) : failure && !failure.field ? (
              <Txt size={13} lh={18} color={p.flare} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 6 }}>
                {failure.text}
              </Txt>
            ) : null}
          </View>
        )}
      </PageScreen>
    </KeyboardAvoidingView>
  );
}
