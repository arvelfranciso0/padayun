/**
 * Learn more about light and dark modes:
 * https://docs.expo.dev/guides/color-schemes/
 */

import { Colors, InkGradient } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

export function useTheme() {
  const scheme = useColorScheme();
  const theme = scheme === 'dark' ? 'dark' : 'light';

  return Colors[theme];
}

/**
 * The palette plus the things a gradient needs. Screens use this; `useTheme`
 * stays as it was for the Expo scaffolding that already depends on its shape.
 */
export function usePalette() {
  const scheme = useColorScheme();
  const theme = scheme === 'dark' ? 'dark' : 'light';

  return {
    ...Colors[theme],
    isDark: theme === 'dark',
    gradient: InkGradient[theme],
    gradientProps: {
      colors: InkGradient[theme],
      locations: InkGradient.locations,
      start: InkGradient.start,
      end: InkGradient.end,
    },
  };
}
