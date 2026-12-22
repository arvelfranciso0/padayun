import { Pressable, View } from 'react-native';

import { usePalette } from '@/hooks/use-theme';

import { Txt } from './base';

/**
 * The inner-screen header: a mono breadcrumb back-link over a Sora title. The
 * design never uses a native navigation bar, so `headerShown` stays false and
 * every screen draws its own.
 */
export function TopBar({
  back,
  title,
  onBack,
  right,
}: {
  /** Label for the back link, without the arrow. */
  back?: string;
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
}) {
  const p = usePalette();

  return (
    <View style={{ gap: 5, paddingHorizontal: 22 }}>
      {back ? (
        <Pressable onPress={onBack} style={{ alignSelf: 'flex-start' }} hitSlop={8}>
          <Txt role="mono" size={11} color={p.dim}>
            {`← ${back}`}
          </Txt>
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Txt role="display" size={28} tracking={-0.9} style={{ flex: 1 }}>
          {title}
        </Txt>
        {right}
      </View>
    </View>
  );
}
