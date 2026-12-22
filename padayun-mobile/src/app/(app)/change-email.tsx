import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';

import { Header, PageScreen, PrimaryButton, Rise, Txt } from '@/components/pad';
import { AuthIntro } from '@/components/pad/auth-screen';
import { CODE_LENGTH, CodeInput, useResendTimer, type CodeInputHandle } from '@/components/pad/code-input';
import { useProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage, type AuthError } from '@/lib/auth-errors';
import { goBack } from '@/lib/navigation';

type Step = 'current' | 'new' | 'done';

/** Codes that mean this one is spent: clear it, and point at "Send a new code". */
const SPENT = new Set(['OTP_EXPIRED', 'TOO_MANY_ATTEMPTS']);

/**
 * Change email, from Edit profile: a code to the current address first, then
 * one to the new address. Two codes, so a stolen session alone can't move the
 * account to someone else's inbox, and a typo can't lock the owner out: until
 * the second code checks out, they keep signing in with the old address.
 *
 * Better Auth's emailOTP plugin: `sendVerificationOtp` to the current address,
 * `requestEmailChange({ newEmail, otp })` checks that code and emails the new
 * address, `changeEmail({ newEmail, otp })` makes the switch. Checking the
 * first code uses it up, so a new second code means starting again from a new
 * first one.
 */
export default function ChangeEmail() {
  const p = usePalette();
  const profile = useProfile();
  const { email: newEmail = '' } = useLocalSearchParams<{ email?: string }>();
  /** The address before the change: the profile's switches to the new one as soon as it's done. */
  const [current] = useState(profile.email);

  const [step, setStep] = useState<Step>('current');
  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const codeRef = useRef<CodeInputHandle>(null);
  const timer = useResendTimer();

  /** Runs a call with the button busy; returns its error, showing why it failed. */
  const run = async (call: () => Promise<{ error: AuthError }>) => {
    setBusy(true);
    setFailure(null);
    const error = await attempt(call);
    setBusy(false);
    if (error) setFailure(authMessage(error));
    return error;
  };

  const sendToCurrent = () =>
    run(() => authClient.emailOtp.sendVerificationOtp({ email: current, type: 'email-verification' }));

  // The first code goes out as the screen opens: Save on Edit profile was the ask.
  // Once only, even when development mode runs effects twice.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !current) return;
    started.current = true;
    void sendToCurrent();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);

  const next = async () => {
    if (busy) return;
    if (step === 'done') {
      router.dismissTo('/account');
      return;
    }
    if (code.length < CODE_LENGTH) return;

    const error =
      step === 'current'
        ? await run(() => authClient.emailOtp.requestEmailChange({ newEmail, otp: code }))
        : await run(() => authClient.emailOtp.changeEmail({ newEmail, otp: code }));
    if (error) {
      if (error.code && SPENT.has(error.code)) setCode('');
      return;
    }
    setCode('');
    if (step === 'current') {
      setResent(false);
      timer.restart();
      setStep('new');
      return;
    }
    // The session still holds the old address: fetch it again so Account shows the new one.
    authClient.$store.notify('$sessionSignal');
    setStep('done');
  };

  const resend = async () => {
    setCode('');
    timer.restart();
    codeRef.current?.focus();
    // A new code for the new address needs a new one for the current address first.
    if (step === 'new') setStep('current');
    if (await sendToCurrent()) return;
    setResent(true);
  };

  const target = step === 'current' ? current : newEmail;
  const cta =
    step === 'done'
      ? 'Back to account'
      : busy
        ? 'Checking…'
        : code.length < CODE_LENGTH
          ? `Enter the ${CODE_LENGTH}-digit code`
          : step === 'current'
            ? 'Continue'
            : 'Change email';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={
          <Header
            title="Change email"
            subtitle={step === 'done' ? undefined : `Step ${step === 'current' ? 1 : 2} of 2`}
            onBack={() => (step === 'done' ? router.dismissTo('/account') : goBack('/edit-profile'))}
          />
        }
        footer={
          <PrimaryButton
            label={cta}
            disabled={busy || (step !== 'done' && code.length < CODE_LENGTH)}
            onPress={next}
          />
        }
        contentStyle={{ paddingHorizontal: 22, paddingTop: 12 }}>
        <Rise key={step} style={{ gap: 24 }}>
          {step === 'done' ? (
            <View style={{ paddingTop: 40 }}>
              <AuthIntro icon="check" title="Email changed">
                {'From now on you log in with '}
                <Txt role="bodySemi" size={14.5} color={p.text}>
                  {newEmail}
                </Txt>
                {'. Your topics and plan are where you left them.'}
              </AuthIntro>
            </View>
          ) : (
            <>
              <AuthIntro icon="shield" title={step === 'current' ? 'First, confirm it’s you' : 'Now, the new address'}>
                {step === 'current' ? 'We sent a code to your current email, ' : 'We sent a code to '}
                <Txt role="bodySemi" size={14.5} color={p.text}>
                  {target}
                </Txt>
                {step === 'current'
                  ? `. After that, one goes to ${newEmail}.`
                  : '. It expires in 10 minutes. Until you enter it, you still log in with your current email.'}
              </AuthIntro>

              <CodeInput
                value={code}
                onChange={(value) => {
                  setCode(value);
                  setFailure(null);
                }}
                onSubmit={next}
                inputRef={codeRef}
                label={step === 'current' ? 'Code sent to your current email' : 'Code sent to your new email'}
              />

              {failure ? (
                <Txt
                  size={13}
                  lh={18}
                  color={p.flare}
                  accessibilityLiveRegion="polite"
                  style={{ textAlign: 'center' }}>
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
                      {step === 'current' ? 'Send a new code' : 'Start again with a new code'}
                    </Txt>
                  </Pressable>
                )}
                <Pressable onPress={() => goBack('/edit-profile')} hitSlop={8} accessibilityRole="button">
                  <Txt size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
                    Wrong address? Change it
                  </Txt>
                </Pressable>
              </View>

              {step === 'new' ? (
                <Txt size={12.5} lh={18} color={p.dim} style={{ textAlign: 'center' }}>
                  No code? An address that already has a Padayon account can’t be used. Check spam too.
                </Txt>
              ) : null}
            </>
          )}
        </Rise>
      </PageScreen>
    </KeyboardAvoidingView>
  );
}
