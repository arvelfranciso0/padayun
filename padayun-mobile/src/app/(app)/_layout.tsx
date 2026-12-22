import { Stack } from 'expo-router';

/**
 * The authed stack. `(tabs)` is the hub with the floating bar; topic screens and
 * the create wizard push over it. Only reachable signed in: the root layout
 * guards it with `Stack.Protected`.
 */
export default function AppLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  );
}
