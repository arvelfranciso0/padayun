import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useImperativeHandle, useRef, useState, type ComponentRef } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Radius, Type } from '@/constants/theme';
import { COVERS } from '@/data/images';
import { useAfterSignIn } from '@/hooks/use-after-sign-in';
import { usePalette } from '@/hooks/use-theme';
import { authClient } from '@/lib/auth';
import { attempt, authMessage } from '@/lib/auth-errors';
import { holdPassword } from '@/lib/held-password';
import {
  hardToGuess,
  longEnough,
  passwordIssue,
  passwordLength,
  passwordStrength,
  PASSWORD_MAX,
  PASSWORD_MIN,
  type PasswordContext,
} from '@/lib/password-policy';

import { Card, Kicker, Logo, Rise, Txt } from './base';
import { PrimaryButton } from './controls';
import { Icon, type IconName } from './icon';
import { useAutoFocus } from './use-auto-focus';

/** RN 0.88's strict types: a TextInput ref holds this instance type, not `TextInput`. */
export type TextInputHandle = ComponentRef<typeof TextInput>;

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The rules shown under a new password, live (lib/password-policy.ts; the
 * server checks again, and against breached passwords). No character-mix
 * rule: length and not-guessable are what make a password hard to crack.
 */
export const PASSWORD_RULES = [
  { id: 'length', label: `${PASSWORD_MIN} to ${PASSWORD_MAX} characters, spaces welcome`, test: (v: string) => longEnough(v) },
  {
    id: 'guess',
    label: 'Not common, and not your name or email',
    test: (v: string, context?: PasswordContext) => passwordLength(v) > 0 && hardToGuess(v, context),
  },
] as const;

type Field = 'name' | 'email' | 'password' | 'confirm';

/**
 * Log in and sign up share one composition. Errors appear once a field has been
 * left (or on submit), never while the user is still typing into it.
 *
 * Sign-up creates the account with no session (padayun-backend requires a
 * verified email) and goes on to the code. Login with an unverified email
 * sends a fresh code and goes there too. Either way the typed password is
 * held in memory for the verify step, which must send it.
 */
export function AuthScreen({ mode }: { mode: 'login' | 'signup' }) {
  const p = usePalette();
  const isSignup = mode === 'signup';

  const [values, setValues] = useState<Record<Field, string>>({ name: '', email: '', password: '', confirm: '' });
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const goIn = useAfterSignIn();

  const emailRef = useRef<TextInputHandle>(null);
  const passwordRef = useRef<TextInputHandle>(null);
  const confirmRef = useRef<TextInputHandle>(null);

  const set = (field: Field) => (text: string) => {
    setValues((v) => ({ ...v, [field]: text }));
    setFailure(null);
  };
  const blur = (field: Field) => () => setTouched((t) => ({ ...t, [field]: true }));

  const errors: Partial<Record<Field, string>> = {};
  if (isSignup && values.name.trim().length < 2) errors.name = 'Enter your name.';
  if (!EMAIL.test(values.email.trim())) {
    errors.email = values.email ? 'That email looks incomplete, like name@school.edu.' : 'Enter your email.';
  }
  const context = { email: values.email.trim(), name: values.name.trim() };
  if (isSignup) {
    const issue = passwordIssue(values.password, context);
    if (issue) errors.password = issue;
    if (!values.confirm) errors.confirm = 'Type your password again.';
    else if (values.confirm !== values.password) errors.confirm = 'Passwords don’t match.';
  } else if (!values.password) {
    errors.password = 'Enter your password.';
  }

  const shown = (field: Field) => (submitted || touched[field] ? errors[field] : undefined);
  const valid = Object.keys(errors).length === 0;

  const submit = async () => {
    setSubmitted(true);
    if (!valid || busy) return;
    setBusy(true);
    setFailure(null);
    const email = values.email.trim();
    const { password } = values;

    if (isSignup) {
      // A taken email is answered like a new one (the server can't say it's taken).
      const error = await attempt(() => authClient.signUp.email({ name: values.name.trim(), email, password }));
      setBusy(false);
      if (error) {
        setFailure(authMessage(error));
        return;
      }
      holdPassword(email, password);
      router.push({ pathname: '/verify', params: { email } });
      return;
    }

    const error = await attempt(() => authClient.signIn.email({ email, password }));
    if (error?.code === 'EMAIL_NOT_VERIFIED') {
      holdPassword(email, password);
      // If this is refused (too many codes), the verify screen's resend says so.
      await attempt(() => authClient.emailOtp.sendVerificationOtp({ email, type: 'email-verification' }));
      setBusy(false);
      router.push({ pathname: '/verify', params: { email, from: 'login' } });
      return;
    }
    if (error) {
      setBusy(false);
      setFailure(authMessage(error));
      return;
    }
    // Stays busy until the session arrives and Home replaces this screen.
    goIn('/');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.paper }} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Rise style={{ flex: 1 }}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ flexGrow: 1 }}>
            <View style={{ height: isSignup ? 300 : 340, backgroundColor: p.fold }}>
              <Image
                source={COVERS['night-desk']}
                contentFit="cover"
                style={{ position: 'absolute', width: '100%', height: '100%' }}
              />
              <LinearGradient
                colors={['rgba(10,25,22,0.45)', 'rgba(10,25,22,0.1)', 'rgba(10,25,22,0.8)']}
                locations={[0, 0.4, 1]}
                style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
              />
              <View
                style={{
                  flex: 1,
                  paddingTop: 64,
                  paddingBottom: 54,
                  paddingHorizontal: 24,
                  justifyContent: 'space-between',
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Logo size={34} color="#FFFFFF" />
                  <Txt role="display" size={15} tracking={2.4} color="#fff">
                    PADAYON
                  </Txt>
                </View>
                <View style={{ gap: 8 }}>
                  <Txt role="display" size={30} lh={34} tracking={-1.1} color="#fff">
                    {isSignup ? 'One deadline is enough to start.' : 'Welcome back.'}
                  </Txt>
                  <Txt size={14.5} lh={21} color="rgba(255,255,255,0.88)" style={{ maxWidth: 290 }}>
                    {isSignup
                      ? 'Tell us what is coming and how long your evenings are. The plan is built from that.'
                      : 'The plan kept running. Twelve days to the exam.'}
                  </Txt>
                </View>
              </View>
            </View>

            <View
              style={{
                marginTop: -30,
                borderTopLeftRadius: Radius.xxl,
                borderTopRightRadius: Radius.xxl,
                backgroundColor: p.paper,
                padding: 22,
                paddingTop: 26,
                gap: 11,
                flex: 1,
              }}>
              {isSignup ? (
                <AuthField
                  label="Name"
                  value={values.name}
                  onChangeText={set('name')}
                  onBlur={blur('name')}
                  error={shown('name')}
                  placeholder="Your full name"
                  autoComplete="name"
                  textContentType="name"
                  autoCapitalize="words"
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                  submitBehavior="submit"
                />
              ) : null}

              <AuthField
                ref={emailRef}
                label="Email"
                value={values.email}
                onChangeText={set('email')}
                onBlur={blur('email')}
                error={shown('email')}
                placeholder="name@school.edu"
                autoComplete="email"
                textContentType={isSignup ? 'username' : 'emailAddress'}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                submitBehavior="submit"
              />

              <AuthField
                ref={passwordRef}
                label="Password"
                value={values.password}
                onChangeText={set('password')}
                onBlur={blur('password')}
                error={shown('password')}
                secret
                placeholder={isSignup ? 'Create a password' : 'Your password'}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                textContentType={isSignup ? 'newPassword' : 'password'}
                returnKeyType={isSignup ? 'next' : 'go'}
                onSubmitEditing={isSignup ? () => confirmRef.current?.focus() : submit}
                submitBehavior={isSignup ? 'submit' : 'blurAndSubmit'}
              />

              {isSignup ? (
                <>
                  <View style={{ gap: 6, paddingHorizontal: 6 }}>
                    <PasswordChecks value={values.password} context={context} />
                  </View>

                  <AuthField
                    ref={confirmRef}
                    label="Confirm password"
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
                      <Check
                        ok={values.confirm === values.password && values.password.length > 0}
                        label="Both passwords match"
                      />
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 11, paddingTop: 4 }}>
                    <Icon name="shield" size={20} color={p.ink} />
                    <Txt size={12.5} lh={18} color={p.dim} style={{ flex: 1 }}>
                      Your materials stay on your device unless you ask for them to be analysed.
                    </Txt>
                  </View>

                  <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 6 }}>
                    {'By creating an account you agree to the '}
                    <Txt
                      role="bodySemi"
                      size={12.5}
                      color={p.ink}
                      accessibilityRole="link"
                      onPress={() => router.push({ pathname: '/legal', params: { doc: 'terms' } })}>
                      Terms of use
                    </Txt>
                    {' and '}
                    <Txt
                      role="bodySemi"
                      size={12.5}
                      color={p.ink}
                      accessibilityRole="link"
                      onPress={() => router.push({ pathname: '/legal', params: { doc: 'privacy' } })}>
                      Privacy policy
                    </Txt>
                    .
                  </Txt>
                </>
              ) : (
                <Pressable
                  onPress={() =>
                    router.push({ pathname: '/forgot-password', params: { email: values.email.trim() } })
                  }
                  hitSlop={10}
                  accessibilityRole="link"
                  style={{ alignSelf: 'flex-end' }}>
                  <Txt role="bodySemi" size={13} color={p.ink}>
                    Forgot password?
                  </Txt>
                </Pressable>
              )}

              {submitted && !valid ? (
                <Txt size={13} color={p.flare} accessibilityLiveRegion="polite">
                  {isSignup ? 'Check the fields marked above.' : 'Check your email and password.'}
                </Txt>
              ) : failure ? (
                <Txt size={13} lh={18} color={p.flare} accessibilityLiveRegion="polite">
                  {failure}
                </Txt>
              ) : null}

              <PrimaryButton
                label={busy ? (isSignup ? 'Creating your account…' : 'Logging in…') : isSignup ? 'Create account' : 'Log in'}
                disabled={busy}
                onPress={submit}
                style={{ marginTop: 5 }}
              />

              {/* Google and Apple buttons, with an "or" divider, return once the backend offers them. */}

              <View style={{ flex: 1, minHeight: 12 }} />

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                <Txt size={13.5} color={p.dim}>
                  {isSignup ? 'Already have an account?' : 'First time here?'}
                </Txt>
                <Pressable onPress={() => router.replace(isSignup ? '/login' : '/signup')} hitSlop={8}>
                  <Txt role="bodySemi" size={13.5} color={p.ink}>
                    {isSignup ? 'Log in' : 'Create one'}
                  </Txt>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </Rise>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** A labelled input on a card. Coral border and message only for an error. */
export function AuthField({
  label,
  error,
  secret,
  ref,
  autoFocus,
  ...input
}: TextInputProps & {
  label: string;
  error?: string;
  secret?: boolean;
  ref?: React.Ref<TextInputHandle>;
}) {
  const p = usePalette();
  const [hidden, setHidden] = useState(true);
  const [focused, setFocused] = useState(false);

  // Own the instance so web can focus it after hydration; callers still get it through `ref`.
  const inputRef = useRef<TextInputHandle>(null);
  useImperativeHandle(ref, () => inputRef.current as TextInputHandle, []);
  const nativeAutoFocus = useAutoFocus(inputRef, autoFocus);

  return (
    <View style={{ gap: 6 }}>
      <Card
        style={{
          borderRadius: Radius.sm,
          paddingVertical: 12,
          paddingHorizontal: 18,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          borderWidth: 1.5,
          borderColor: error ? p.flare : focused ? p.ink : 'transparent',
        }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Kicker size={9.5} color={error ? p.flare : undefined}>
            {label}
          </Kicker>
          <TextInput
            ref={inputRef}
            {...input}
            autoFocus={nativeAutoFocus}
            secureTextEntry={secret ? hidden : false}
            placeholderTextColor={p.dim}
            selectionColor={p.ink}
            accessibilityLabel={label}
            accessibilityHint={error}
            onFocus={(e) => {
              setFocused(true);
              input.onFocus?.(e);
            }}
            onBlur={(e) => {
              setFocused(false);
              input.onBlur?.(e);
            }}
            style={{ fontFamily: Type.body, fontSize: 15.5, color: p.text, paddingVertical: 2 }}
          />
        </View>
        {secret ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={hidden ? `Show ${label.toLowerCase()}` : `Hide ${label.toLowerCase()}`}>
            <Txt role="bodySemi" size={12.5} color={p.ink}>
              {hidden ? 'Show' : 'Hide'}
            </Txt>
          </Pressable>
        ) : null}
      </Card>
      {error ? (
        <Txt size={12.5} color={p.flare} style={{ paddingHorizontal: 6 }}>
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * The rules for a new password, ticked as they're met, and a rough
 * strength meter under them: four segments and a word, read out by screen
 * readers as one line. Jade and dim only: a weak password isn't a failure
 * (coral is kept for those), just not finished yet.
 */
export function PasswordChecks({ value, context }: { value: string; context?: PasswordContext }) {
  const p = usePalette();
  const { score, label } = passwordStrength(value, context);
  const fill = score >= 2 ? p.ink : p.dim;

  return (
    <>
      {PASSWORD_RULES.map((rule) => (
        <Check key={rule.id} ok={rule.test(value, context)} label={rule.label} />
      ))}
      {value ? (
        <View
          accessible
          accessibilityLabel={`Password strength: ${label}`}
          accessibilityLiveRegion="polite"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 2 }}>
          <View style={{ flexDirection: 'row', gap: 4, flex: 1 }}>
            {[1, 2, 3].map((n) => (
              <View
                key={n}
                style={{ flex: 1, height: 4, borderRadius: Radius.pill, backgroundColor: score >= n ? fill : p.line }}
              />
            ))}
          </View>
          <Txt role="mono" size={11} color={score >= 2 ? p.ink : p.dim}>
            {label}
          </Txt>
        </View>
      ) : null}
    </>
  );
}

/** One live rule: jade check when met, an empty ring while not. */
export function Check({ ok, label }: { ok: boolean; label: string }) {
  const p = usePalette();

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 9,
          backgroundColor: ok ? p.ink : 'transparent',
          borderWidth: ok ? 0 : 1.5,
          borderColor: p.line,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {ok ? <Icon name="check" size={11} color={p.onInk} stroke={2.8} /> : null}
      </View>
      <Txt size={12.5} color={ok ? p.text : p.dim}>
        {label}
      </Txt>
    </View>
  );
}

/** Centred icon disc, heading and one line of context: the top of every auth step. */
export function AuthIntro({
  icon,
  title,
  body,
  children,
}: {
  icon: IconName;
  title: string;
  body?: string;
  children?: React.ReactNode;
}) {
  const p = usePalette();

  return (
    <View style={{ alignItems: 'center', gap: 16 }}>
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: 38,
          backgroundColor: p.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name={icon} size={34} color={p.ink} />
      </View>
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Txt role="display" size={26} tracking={-0.8} style={{ textAlign: 'center' }}>
          {title}
        </Txt>
        <Txt size={14.5} lh={21} color={p.dim} style={{ textAlign: 'center', maxWidth: 300 }}>
          {body ?? children}
        </Txt>
      </View>
    </View>
  );
}
