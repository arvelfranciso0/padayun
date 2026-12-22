import { DMMono_400Regular, DMMono_500Medium } from '@expo-google-fonts/dm-mono';
import {
  Figtree_400Regular,
  Figtree_500Medium,
  Figtree_600SemiBold,
} from '@expo-google-fonts/figtree';
import { Sora_600SemiBold, Sora_700Bold } from '@expo-google-fonts/sora';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';

import { Colors } from '@/constants/theme';
import { authClient } from '@/lib/auth';
import { forgetOtherTonights } from '@/data/tonight';
import { forgetOtherUsers } from '@/lib/picked-files';
import { queryClient } from '@/lib/query';

SplashScreen.preventAutoHideAsync();

/**
 * Fonts, theme, and the session gate.
 *
 * `(app)` and `(modal)` are only reachable with a session (`Stack.Protected`):
 * signed out, the router falls back to `(auth)`, whose first screen is login.
 * `(auth)` itself stays open while signed in, because the verify screen also
 * confirms a new email from Edit profile. `legal` is open to everyone.
 */
export default function RootLayout() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const palette = Colors[scheme];

  const [loaded, error] = useFonts({
    Sora_600SemiBold,
    Sora_700Bold,
    Figtree_400Regular,
    Figtree_500Medium,
    Figtree_600SemiBold,
    DMMono_400Regular,
    DMMono_500Medium,
  });

  // On iOS and Android a returning user's session comes from SecureStore at
  // once. Only wait on the network when there's nothing cached: offline, the
  // cached session carries on, and only the server's 401 ends it.
  //
  // Only the first check holds the splash. Later refreshes (after sign-up,
  // login, on focus) report `isPending` again while signed out, and
  // unmounting the navigator for them would drop the user on its first
  // screen. So once settled, it stays settled (React's "adjust state while
  // rendering" pattern, guarded so it sets at most once).
  const { data: session, isPending } = authClient.useSession();
  const fontsReady = loaded || !!error;
  const [sessionReady, setSessionReady] = useState(false);
  if (!sessionReady && (!isPending || !!session)) setSessionReady(true);

  // Signing out, deleting the account or logging in as someone else drops
  // everything fetched for the previous user, so nothing of theirs shows.
  const userId = session?.user.id;
  useEffect(() => {
    queryClient.clear();
    // Someone signed in: files another account picked on this device and
    // never uploaded aren't theirs to see. Only on a known user, never on an
    // empty session, which is also what an offline start looks like.
    if (userId) {
      void forgetOtherUsers(userId);
      void forgetOtherTonights(userId);
    }
  }, [userId]);

  useEffect(() => {
    if (fontsReady && sessionReady) {
      SplashScreen.hideAsync();
    }
  }, [fontsReady, sessionReady]);

  if (!fontsReady || !sessionReady) {
    return null;
  }

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: {
      ...base.colors,
      background: palette.paper,
      card: palette.card,
      text: palette.text,
      primary: palette.ink,
      border: palette.line,
    },
  };

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider value={navigationTheme}>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.paper },
          }}>
          <Stack.Protected guard={!!session}>
            <Stack.Screen name="(app)" />
            <Stack.Screen name="(modal)" />
          </Stack.Protected>
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="legal" />
        </Stack>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
