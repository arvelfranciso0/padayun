import { Stack } from 'expo-router';

/**
 * feedback → adapted → wont-fit is a consequence chain, not browsable history.
 * Each of those screens navigates with `router.replace`, so the back gesture
 * can't re-rate a session that has already been rated.
 */
export default function ModalLayout() {
  return <Stack screenOptions={{ headerShown: false, presentation: 'modal' }} />;
}
