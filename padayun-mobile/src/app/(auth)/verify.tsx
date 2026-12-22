import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';

import { Header, PageScreen, PrimaryButton, Txt } from '@/components/pad';
import { AuthField, AuthIntro, PasswordChecks } from '@/components/pad/auth-screen';
import { CODE_LENGTH, CodeInput, useResendTimer, type CodeInputHandle } from '@/components/pad/code-input';
import { useAfterSignIn } from '@/hooks/use-after-sign-in';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage } from '@/lib/auth-errors';
import { passwordIssue } from '@/lib/password-policy';
import { dropHeldPassword, heldPasswordFor } from '@/lib/held-password';
import { goBack } from '@/lib/navigation';

/** Codes that mean this one is spent: clear it, and point at "Send a new code". */
/** The server's refusals of the password itself: the person needs to type a new one. */
const NEW_PASSWORD_REFUSED = new Set(['WEAK_PASSWORD', 'BREACHED_PASSWORD']);

const SPENT = new Set(['OTP_EXPIRED', 'TOO_MANY_ATTEMPTS']);

/**
 * Email verification: confirm the address a new account signed up with, which
 * also signs in. Reached from sign-up, or from login with an unverified email
 * (`from=login`). Changing the email of an account is Change email's job.
 *
 * padayun-backend needs the password with the code (whoever proves the email
 * chooses the password). It comes from the screen before, held in memory; if
 * the app was reloaded in between, this screen asks for it.
 */
export default function Verify() {
  const p = usePalette();
  const { email, from } = useLocalSearchParams<{ email?: string; from?: 'login' }>();
  const inputRef = useRef<CodeInputHandle>(null);
  const goIn = useAfterSignIn();

  // A password held from sign-up or login, unless it doesn't meet today's rules
  // (an account made before they changed): then this screen asks for a new one.
  const [held, setHeld] = useState(() => {
    const password = heldPasswordFor(email);
    return password && !passwordIssue(password, { email }) ? password : undefined;
  });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const timer = useResendTimer();

  const needsPassword = !held;
  const passwordOk = !needsPassword || !passwordIssue(password, { email });
  const complete = code.length === CODE_LENGTH && passwordOk && !!email;

  const typeCode = (next: string) => {
    setCode(next);
    setFailure(null);
  };

  const verify = async () => {
    if (!complete || busy) return;

    setBusy(true);
    setFailure(null);
    // The password isn't part of Better Auth's verify-email body: Padayon's
    // server requires it. A variable, not an inline literal, so it type-checks.
    const body = { email, otp: code, password: held ?? password };
    const error = await attempt(() => authClient.emailOtp.verifyEmail(body));
    if (error) {
      setBusy(false);
      setFailure(authMessage(error));
      if (error.code && SPENT.has(error.code)) setCode('');
      // The server refused the password held from the last screen (known from a breach): ask for another here.
      if (held && error.code && NEW_PASSWORD_REFUSED.has(error.code)) {
        dropHeldPassword();
        setHeld(undefined);
      }
      return;
    }
    dropHeldPassword();
    // Signed in now. Replace once the session lands, so back can't return to the code.
    goIn('/create');
  };

  // Fixing a typo goes back to wherever the address was typed.
  const changeEmail = () => router.replace(from === 'login' ? '/login' : '/signup');

  const resend = async () => {
    setCode('');
    setFailure(null);
    timer.restart();
    inputRef.current?.focus();
    if (!email) return;
    const error = await attempt(() => authClient.emailOtp.sendVerificationOtp({ email, type: 'email-verification' }));
    if (error) {
      setFailure(authMessage(error));
      return;
    }
    setResent(true);
  };

  const cta = busy
    ? 'Checking…'
    : code.length < CODE_LENGTH
      ? `Enter the ${CODE_LENGTH}-digit code`
      : !passwordOk
        ? 'Enter your password'
        : 'Verify and continue';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={
          <Header title="Verify your email" onBack={() => goBack(from === 'login' ? '/login' : '/signup')} />
        }
        footer={<PrimaryButton label={cta} disabled={!complete || busy} onPress={verify} />}
        contentStyle={{ paddingHorizontal: 22, gap: 26, paddingTop: 12 }}>
        <AuthIntro icon="shield" title="Check your inbox">
          {from === 'login' ? 'Your email isn’t confirmed yet. We sent a ' : `We sent a `}
          {`${CODE_LENGTH}-digit code to `}
          <Txt role="bodySemi" size={14.5} color={p.text}>
            {email || 'your email'}
          </Txt>
          . It expires in 10 minutes.
        </AuthIntro>

        <CodeInput value={code} onChange={typeCode} onSubmit={verify} inputRef={inputRef} />

        {needsPassword ? (
          <View style={{ gap: 8 }}>
            <AuthField
              label="Your password"
              value={password}
              onChangeText={(text) => {
                setPassword(text);
                setFailure(null);
              }}
              secret
              placeholder="The password for this account"
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="go"
              onSubmitEditing={verify}
            />
            <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 6 }}>
              Confirming your email sets this as the account’s password.
            </Txt>
            <View style={{ gap: 6, paddingHorizontal: 6 }}>
              <PasswordChecks value={password} context={{ email }} />
            </View>
          </View>
        ) : null}

        {failure ? (
          <Txt size={13} lh={18} color={p.flare} accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
            {failure}
          </Txt>
        ) : null}

        <View style={{ alignItems: 'center', gap: 8 }}>
          {timer.wait > 0 ? (
            <Txt size={13.5} color={p.dim}>
              {resent ? 'New code sent. ' : ''}
              {`You can ask for another in ${timer.label}`}
            </Txt>
          ) : (
            <Pressable onPress={resend} hitSlop={8} accessibilityRole="button">
              <Txt role="bodySemi" size={14} color={p.ink}>
                Send a new code
              </Txt>
            </Pressable>
          )}
          <Pressable onPress={changeEmail} hitSlop={8} accessibilityRole="button">
            <Txt size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
              Wrong email? Change it
            </Txt>
          </Pressable>
        </View>

        <Txt size={12.5} lh={18} color={p.dim} style={{ textAlign: 'center' }}>
          Can’t find it? Check spam, or wait a minute. School inboxes can be slow.
        </Txt>
      </PageScreen>
    </KeyboardAvoidingView>
  );
}
