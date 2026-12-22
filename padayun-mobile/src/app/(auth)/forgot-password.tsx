import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';

import { Header, PageScreen, PrimaryButton, Rise, Txt } from '@/components/pad';
import { AuthField, AuthIntro, Check, EMAIL, PasswordChecks, type TextInputHandle } from '@/components/pad/auth-screen';
import { CODE_LENGTH, CodeInput, useResendTimer, type CodeInputHandle } from '@/components/pad/code-input';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage, type AuthError } from '@/lib/auth-errors';
import { goBack } from '@/lib/navigation';
import { passwordIssue } from '@/lib/password-policy';

type Step = 'email' | 'code' | 'password' | 'done';
const ORDER: Step[] = ['email', 'code', 'password', 'done'];

/**
 * Forgot password: email → code → new password → done, as local state on one
 * route so back steps through the flow instead of leaving it.
 *
 * Better Auth's emailOTP plugin: `emailOtp.requestPasswordReset({ email })`
 * sends the code (an unknown email gets the same answer and no email),
 * `emailOtp.checkVerificationOtp({ type: 'forget-password' })` checks it at the
 * code step without using it up, and `emailOtp.resetPassword` saves. A reset
 * logs out every device.
 */
export default function ForgotPassword() {
  const p = usePalette();
  const params = useLocalSearchParams<{ email?: string }>();

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState(params.email ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [tried, setTried] = useState<Partial<Record<Step, boolean>>>({});
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const codeRef = useRef<CodeInputHandle>(null);
  const confirmRef = useRef<TextInputHandle>(null);
  const timer = useResendTimer();

  const emailError = !EMAIL.test(email.trim())
    ? email
      ? 'That email looks incomplete, like name@school.edu.'
      : 'Enter the email you signed up with.'
    : undefined;
  // Only the email in the form, as the server checks: never the account's name, which a stranger mustn't learn about.
  const passwordError = passwordIssue(password, { email: email.trim() });
  const confirmError = !confirm ? 'Type your new password again.' : confirm !== password ? 'Passwords don’t match.' : undefined;
  const show = (field: string, error: string | undefined) => (tried[step] || touched[field] ? error : undefined);

  const back = () => {
    setFailure(null);
    const i = ORDER.indexOf(step);
    if (step === 'email' || step === 'done') goBack('/login');
    else setStep(ORDER[i - 1]);
  };

  // Android's back button steps back through the flow too.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'email' || step === 'done') return false;
      setStep(ORDER[ORDER.indexOf(step) - 1]);
      return true;
    });
    return () => sub.remove();
  }, [step]);

  /** Runs one step's call with the button busy; returns whether it worked, showing why not. */
  const run = async (call: () => Promise<{ error: AuthError }>) => {
    setBusy(true);
    setFailure(null);
    const error = await attempt(call);
    setBusy(false);
    if (error) setFailure(authMessage(error));
    return error;
  };

  const sendCode = () => run(() => authClient.emailOtp.requestPasswordReset({ email: email.trim() }));

  const next = async () => {
    setTried((t) => ({ ...t, [step]: true }));
    if (busy) return;
    if (step === 'email' && !emailError) {
      if (await sendCode()) return;
      setCode('');
      timer.restart();
      setResent(false);
      setStep('code');
    } else if (step === 'code' && code.length === CODE_LENGTH) {
      const error = await run(() =>
        authClient.emailOtp.checkVerificationOtp({ email: email.trim(), type: 'forget-password', otp: code }),
      );
      if (error) {
        if (error.code === 'OTP_EXPIRED' || error.code === 'TOO_MANY_ATTEMPTS') setCode('');
        return;
      }
      setStep('password');
    } else if (step === 'password' && !passwordError && !confirmError) {
      const error = await run(() => authClient.emailOtp.resetPassword({ email: email.trim(), otp: code, password }));
      if (error) {
        // The code ran out between the two steps: go back for a new one, keeping the message.
        if (error.code === 'OTP_EXPIRED' || error.code === 'INVALID_OTP' || error.code === 'TOO_MANY_ATTEMPTS') {
          setCode('');
          setStep('code');
        }
        return;
      }
      setStep('done');
    } else if (step === 'done') {
      goBack('/login');
    }
  };

  const resend = async () => {
    setCode('');
    timer.restart();
    codeRef.current?.focus();
    if (await sendCode()) return;
    setResent(true);
  };

  const cta: Record<Step, { label: string; disabled?: boolean }> = busy
    ? { email: { label: 'Sending…' }, code: { label: 'Checking…' }, password: { label: 'Saving…' }, done: { label: '' } }
    : {
        email: { label: 'Send code' },
        code:
          code.length === CODE_LENGTH
            ? { label: 'Continue' }
            : { label: `Enter the ${CODE_LENGTH}-digit code`, disabled: true },
        password: { label: 'Save new password' },
        done: { label: 'Back to log in' },
      };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={
          <Header
            title="Reset password"
            subtitle={step === 'done' ? undefined : `Step ${ORDER.indexOf(step) + 1} of 3`}
            onBack={back}
          />
        }
        footer={<PrimaryButton label={cta[step].label} disabled={busy || cta[step].disabled} onPress={next} />}
        contentStyle={{ paddingHorizontal: 22, paddingTop: 12 }}>
        <Rise key={step} style={{ gap: 24 }}>
          {step === 'email' ? (
            <>
              <AuthIntro
                icon="key"
                title="Forgot your password?"
                body="Enter the email you signed up with and we’ll send a 6-digit code to reset it."
              />
              <AuthField
                label="Email"
                value={email}
                onChangeText={setEmail}
                onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                error={show('email', emailError)}
                placeholder="name@school.edu"
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus={!email}
                returnKeyType="send"
                onSubmitEditing={next}
              />
            </>
          ) : null}

          {step === 'code' ? (
            <>
              <AuthIntro icon="shield" title="Check your inbox">
                {'If an account uses '}
                <Txt role="bodySemi" size={14.5} color={p.text}>
                  {email.trim()}
                </Txt>
                {', a code is on its way. It expires in 10 minutes.'}
              </AuthIntro>
              <CodeInput
                value={code}
                onChange={(next) => {
                  setCode(next);
                  setFailure(null);
                }}
                onSubmit={next}
                inputRef={codeRef}
                label="Reset code"
              />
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
                <Pressable onPress={() => setStep('email')} hitSlop={8} accessibilityRole="button">
                  <Txt size={13.5} color={p.dim} style={{ textDecorationLine: 'underline' }}>
                    Use a different email
                  </Txt>
                </Pressable>
              </View>
            </>
          ) : null}

          {step === 'password' ? (
            <>
              <AuthIntro
                icon="key"
                title="Choose a new password"
                body="Your plan and materials stay exactly as they are. Only the password changes."
              />
              <View style={{ gap: 11 }}>
                <AuthField
                  label="New password"
                  value={password}
                  onChangeText={setPassword}
                  onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                  error={show('password', passwordError)}
                  secret
                  placeholder="Create a password"
                  autoComplete="new-password"
                  textContentType="newPassword"
                  autoFocus
                  returnKeyType="next"
                  onSubmitEditing={() => confirmRef.current?.focus()}
                  submitBehavior="submit"
                />
                <View style={{ gap: 6, paddingHorizontal: 6 }}>
                  <PasswordChecks value={password} context={{ email: email.trim() }} />
                </View>
                <AuthField
                  ref={confirmRef}
                  label="Confirm new password"
                  value={confirm}
                  onChangeText={setConfirm}
                  onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
                  error={show('confirm', confirmError)}
                  secret
                  placeholder="Type it again"
                  autoComplete="new-password"
                  textContentType="newPassword"
                  returnKeyType="go"
                  onSubmitEditing={next}
                />
                {confirm ? (
                  <View style={{ paddingHorizontal: 6 }}>
                    <Check ok={confirm === password && password.length > 0} label="Both passwords match" />
                  </View>
                ) : null}
              </View>
            </>
          ) : null}

          {failure ? (
            <Txt size={13} lh={18} color={p.flare} accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
              {failure}
            </Txt>
          ) : null}

          {step === 'done' ? (
            <View style={{ paddingTop: 40 }}>
              <AuthIntro
                icon="check"
                title="Password updated"
                body="Log in with your new password. You’ve been logged out everywhere else. Your topics and plan are where you left them."
              />
            </View>
          ) : null}
        </Rise>
      </PageScreen>
    </KeyboardAvoidingView>
  );
}
