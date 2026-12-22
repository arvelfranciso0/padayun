import { router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { BackHandler } from 'react-native';

import { Header, PageScreen, PrimaryButton, Rise } from '@/components/pad';
import { AuthIntro } from '@/components/pad/auth-screen';

/**
 * After Delete account. Signed out by then, so it lives in this group: the
 * signed-in screens close as soon as the session is gone. There is no account
 * to go back to, so back (gesture or Android button) does nothing here.
 */
export default function AccountDeleted() {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, []);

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
