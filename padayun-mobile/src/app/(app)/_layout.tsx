import { Stack } from 'expo-router';

/**
 * The authed stack. `(tabs)` is the hub with the floating bar; topic screens and
 * the create wizard push over it. Once auth exists this is where the redirect
 * to `(auth)` belongs.
 */
export default function AppLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  );
}
