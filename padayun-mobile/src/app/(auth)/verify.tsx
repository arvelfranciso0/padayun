import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';

import { Header, PageScreen, PrimaryButton, Txt } from '@/components/pad';
import { AuthIntro } from '@/components/pad/auth-screen';
import { CODE_LENGTH, CodeInput, useResendTimer, type CodeInputHandle } from '@/components/pad/code-input';
import { updateProfile } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

/**
 * Email verification, for two purposes:
 * - `signup` (default): confirm the address a new account signed up with.
 * - `email`: confirm a new address from Edit profile. Only once the code
 *   checks out does the profile switch to it.
 *
 * Static build: any six digits verify. With Better Auth this is the emailOTP
 * plugin's `verifyEmail` call, and a wrong or expired code comes back as an error.
 */
export default function Verify() {
  const p = usePalette();
  const { email, purpose } = useLocalSearchParams<{ email?: string; purpose?: 'signup' | 'email' }>();
  const changingEmail = purpose === 'email';
  const inputRef = useRef<CodeInputHandle>(null);

  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);
  const timer = useResendTimer();

  const complete = code.length === CODE_LENGTH;

  // Signup is done once the code checks out: replace, so back can't return to the code.
  const verify = () => {
    if (!complete) return;
    if (changingEmail) {
      if (email) updateProfile({ email });
      // Close both the code screen and Edit profile: the change is done.
      router.dismissTo('/account');
    } else {
      router.replace('/create');
    }
  };

  // Fixing a typo goes back to wherever the address was typed.
  const changeEmail = () => (changingEmail ? goBack('/edit-profile') : router.replace('/signup'));

  const resend = () => {
    setCode('');
    timer.restart();
    setResent(true);
    inputRef.current?.focus();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <PageScreen
        header={<Header
            title={changingEmail ? 'Confirm new email' : 'Verify your email'}
            onBack={() => goBack(changingEmail ? '/edit-profile' : '/signup')}
          />}
        footer={
          <PrimaryButton
            label={complete ? (changingEmail ? 'Confirm email' : 'Verify and continue') : `Enter the ${CODE_LENGTH}-digit code`}
            disabled={!complete}
            onPress={verify}
          />
        }
        contentStyle={{ paddingHorizontal: 22, gap: 26, paddingTop: 12 }}>
        <AuthIntro icon="shield" title="Check your inbox">
          {`We sent a ${CODE_LENGTH}-digit code to `}
          <Txt role="bodySemi" size={14.5} color={p.text}>
            {email || 'your email'}
          </Txt>
          . It expires in 10 minutes.
        </AuthIntro>

        <CodeInput value={code} onChange={setCode} onSubmit={verify} inputRef={inputRef} />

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
