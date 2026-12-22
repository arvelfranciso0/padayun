import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';

import { Header, PageScreen, PrimaryButton, Rise, Txt } from '@/components/pad';
import { AuthField, AuthIntro, Check, EMAIL, PASSWORD_RULES, type TextInputHandle } from '@/components/pad/auth-screen';
import { CODE_LENGTH, CodeInput, useResendTimer, type CodeInputHandle } from '@/components/pad/code-input';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

type Step = 'email' | 'code' | 'password' | 'done';
const ORDER: Step[] = ['email', 'code', 'password', 'done'];

/**
 * Forgot password: email → code → new password → done, as local state on one
 * route so back steps through the flow instead of leaving it.
 *
 * Static build: any email gets a "code", any six digits pass. With Better Auth
 * this is the emailOTP plugin: `forgetPassword.emailOtp({ email })` to send,
 * `emailOtp.checkVerificationOtp({ type: 'forget-password' })` at the code step,
 * then `emailOtp.resetPassword({ email, otp, password })` on save.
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

  const codeRef = useRef<CodeInputHandle>(null);
  const confirmRef = useRef<TextInputHandle>(null);
  const timer = useResendTimer();

  const emailError = !EMAIL.test(email.trim())
    ? email
      ? 'That email looks incomplete, like name@school.edu.'
      : 'Enter the email you signed up with.'
    : undefined;
  const passwordError = PASSWORD_RULES.every((r) => r.test(password)) ? undefined : 'Your password needs both rules below.';
  const confirmError = !confirm ? 'Type your new password again.' : confirm !== password ? 'Passwords don’t match.' : undefined;
  const show = (field: string, error: string | undefined) => (tried[step] || touched[field] ? error : undefined);

  const back = () => {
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

  const next = () => {
    setTried((t) => ({ ...t, [step]: true }));
    if (step === 'email' && !emailError) {
      setCode('');
      timer.restart();
      setResent(false);
      setStep('code');
    } else if (step === 'code' && code.length === CODE_LENGTH) {
      setStep('password');
    } else if (step === 'password' && !passwordError && !confirmError) {
      setStep('done');
    } else if (step === 'done') {
      goBack('/login');
    }
  };

  const resend = () => {
    setCode('');
    timer.restart();
    setResent(true);
    codeRef.current?.focus();
  };

  const cta: Record<Step, { label: string; disabled?: boolean }> = {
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
        footer={<PrimaryButton label={cta[step].label} disabled={cta[step].disabled} onPress={next} />}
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
                onChange={setCode}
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
                  {PASSWORD_RULES.map((rule) => (
                    <Check key={rule.id} ok={rule.test(password)} label={rule.label} />
                  ))}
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

          {step === 'done' ? (
            <View style={{ paddingTop: 40 }}>
              <AuthIntro
                icon="check"
                title="Password updated"
                body="Log in with your new password. Your topics and plan are where you left them."
              />
            </View>
          ) : null}
        </Rise>
      </PageScreen>
    </KeyboardAvoidingView>
  );
}
