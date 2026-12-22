import { LinearGradient } from 'expo-linear-gradient';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import type { ComponentRef, Ref } from 'react';
import { Pressable, View, type ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Elevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

import { Txt } from './base';
import { Icon, type IconName } from './icon';

/** Height of the floating bar, so tab screens can pad their scroll content. */
export const TAB_BAR_HEIGHT = 72;

/**
 * The floating pill tab bar. `expo-router/ui`'s `TabList asChild` forwards its
 * props here, so this owns the look while the router owns the state.
 */
export function FloatingTabBar({ children, style, ...rest }: ViewProps) {
  const p = usePalette();
  const insets = useSafeAreaInsets();

  return (
    <View
      {...rest}
      pointerEvents="box-none"
      style={[
        style,
        {
          position: 'absolute',
          left: 24,
          right: 24,
          bottom: insets.bottom + 10,
          height: TAB_BAR_HEIGHT,
          borderRadius: 999,
          ...Elevation.primary,
        },
      ]}>
      <LinearGradient
        {...p.gradientProps}
        style={{
          flex: 1,
          borderRadius: 999,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-around',
          paddingHorizontal: 10,
        }}>
        {children}
      </LinearGradient>
    </View>
  );
}

/**
 * One tab. Focused: a white disc with the jade glyph and its label. Idle: a
 * bare white glyph. `isFocused` and `onPress` come from `TabTrigger asChild`.
 */
export function TabButton({
  icon,
  label,
  isFocused,
  ref,
  ...props
}: TabTriggerSlotProps & { icon: IconName; label: string }) {
  const p = usePalette();

  return (
    <Pressable
      {...props}
      // expo-router 58 still types this as `Ref<View>`, which RN 0.88's strict types no longer
      // equate with a Pressable's host-element ref. At runtime it is the same native view.
      ref={ref as Ref<ComponentRef<typeof Pressable>>}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(isFocused) }}
      style={({ pressed }) => ({
        height: 54,
        minWidth: 54,
        borderRadius: 27,
        paddingHorizontal: isFocused ? 16 : 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        backgroundColor: isFocused ? '#FFFFFF' : 'transparent',
        opacity: pressed ? 0.8 : 1,
      })}>
      <Icon name={icon} size={22} color={isFocused ? p.fold : 'rgba(255,255,255,0.86)'} />
      {isFocused ? (
        <Txt role="bodySemi" size={13} color={p.fold}>
          {label}
        </Txt>
      ) : null}
    </Pressable>
  );
}
