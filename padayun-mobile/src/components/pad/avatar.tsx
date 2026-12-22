import { Image } from 'expo-image';
import { View } from 'react-native';

import { Elevation } from '@/constants/theme';
import { initialOf } from '@/data/profile';
import { usePalette } from '@/hooks/use-theme';

import { InkPanel, Txt } from './base';

/**
 * The profile disc: the user's photo when they have chosen one, otherwise
 * their initial on the jade gradient. Used on Home, Account and Edit profile.
 */
export function Avatar({
  name,
  photo,
  size,
  ring = 3,
  raised,
}: {
  name: string;
  photo?: string | null;
  size: number;
  /** Width of the card-coloured ring that lifts the disc off the page. */
  ring?: number;
  /** Adds the primary (jade) shadow; for the large hero avatars only. */
  raised?: boolean;
}) {
  const p = usePalette();
  const disc = {
    width: size,
    height: size,
    borderRadius: size / 2,
    borderWidth: ring,
    borderColor: p.card,
    overflow: 'hidden' as const,
  };

  // The shadow lives on a wrapper: iOS clips a shadow on a view with overflow hidden.
  return (
    <View style={[{ width: size, height: size, borderRadius: size / 2 }, raised ? Elevation.primary : null]}>
      {photo ? (
        <View style={[disc, { backgroundColor: p.card }]}>
          <Image
            source={{ uri: photo }}
            contentFit="cover"
            accessibilityIgnoresInvertColors
            style={{ width: '100%', height: '100%' }}
          />
        </View>
      ) : (
        <InkPanel style={[disc, { alignItems: 'center', justifyContent: 'center' }]}>
          <Txt role="display" size={Math.round(size * 0.38)} color="#fff">
            {initialOf(name)}
          </Txt>
        </InkPanel>
      )}
    </View>
  );
}
