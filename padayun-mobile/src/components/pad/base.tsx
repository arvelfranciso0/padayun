import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Elevation, Motion, Radius, Type } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

/**
 * The whole motion system: a 10px rise on entry. Every screen mounts through
 * this and nothing else animates.
 */
export function Rise({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useSharedValue(0);

  useEffect(() => {
    t.value = withTiming(1, { duration: Motion.duration });
  }, [t]);

  const animated = useAnimatedStyle(() => ({
    opacity: t.value,
    transform: [{ translateY: (1 - t.value) * Motion.rise }],
  }));

  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}

/**
 * Paper ground, safe area, and the entry rise. `scroll` is on by default
 * because most screens overflow the frame.
 */
export function Screen({
  children,
  scroll = true,
  contentStyle,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();

  const body = scroll ? (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[{ paddingBottom: 28 }, contentStyle]}>
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.paper }} edges={['top', 'bottom']}>
      <Rise style={{ flex: 1 }}>{body}</Rise>
    </SafeAreaView>
  );
}

type TxtRole = 'display' | 'displayBold' | 'body' | 'bodyMedium' | 'bodySemi' | 'mono' | 'monoMedium';

// `role` is omitted from TextProps deliberately: React Native already defines it
// as an ARIA role, and intersecting the two makes every value unassignable.
type TxtProps = Omit<TextProps, 'role'> & {
  role?: TxtRole;
  size?: number;
  color?: string;
  /** Letter spacing, in px, matching the design's `letter-spacing`. */
  tracking?: number;
  lh?: number;
  style?: StyleProp<TextStyle>;
};

export function Txt({ role = 'body', size = 14.5, color, tracking, lh, style, ...rest }: TxtProps) {
  const p = usePalette();

  return (
    <Text
      style={[
        {
          fontFamily: Type[role],
          fontSize: size,
          color: color ?? p.text,
          ...(tracking !== undefined ? { letterSpacing: tracking } : null),
          ...(lh !== undefined ? { lineHeight: lh } : null),
        },
        style,
      ]}
      {...rest}
    />
  );
}

/** The uppercase DM Mono label the design uses above almost every block. */
export function Kicker({
  children,
  color,
  size = 10,
  style,
}: {
  children: React.ReactNode;
  color?: string;
  size?: number;
  style?: StyleProp<TextStyle>;
}) {
  const p = usePalette();

  return (
    <Txt
      role="mono"
      size={size}
      tracking={1.2}
      color={color ?? p.dim}
      style={[{ textTransform: 'uppercase' }, style]}>
      {children}
    </Txt>
  );
}

export function Card({ style, children, ...rest }: ViewProps & { style?: StyleProp<ViewStyle> }) {
  const p = usePalette();

  return (
    <View
      style={[
        { backgroundColor: p.card, borderRadius: Radius.md, ...Elevation.low },
        style,
      ]}
      {...rest}>
      {children}
    </View>
  );
}

/** A jade-gradient surface. Everything the design paints with `--grad`. */
export function InkPanel({
  style,
  children,
  ...rest
}: ViewProps & { style?: StyleProp<ViewStyle> }) {
  const p = usePalette();

  return (
    <LinearGradient {...p.gradientProps} style={[{ borderRadius: Radius.xxl }, style]} {...rest}>
      {children}
    </LinearGradient>
  );
}

/** Decorative translucent circles the design bleeds off the ink panels. */
export function PanelGlow({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View pointerEvents="none" style={[styles.glow, style]} />;
}

export function Divider({ label }: { label?: string }) {
  const p = usePalette();

  if (!label) {
    return <View style={{ height: 1, backgroundColor: p.line }} />;
  }

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 }}>
      <View style={{ flex: 1, height: 1, backgroundColor: p.line }} />
      <Kicker>{label}</Kicker>
      <View style={{ flex: 1, height: 1, backgroundColor: p.line }} />
    </View>
  );
}

/** The Padayon mark. Three strokes, rotated -9°, from the design's SVG. */
export function Logo({ size = 34, color }: { size?: number; color?: string }) {
  const p = usePalette();

  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Path
        d="M22 44 C22 34 30 28 42 28 C56 28 70 33 70 43 C70 52 58 58 46 58 C32 58 22 53 22 44 Z M19 18 C19 13 23 10 28 10 C33.5 10 37 13.5 37 19 C37 24 33 26 28 26 C23 26 19 23 19 18 Z M45 70 C45 67 49 65 56 65 C64 65 69 70 69 78 C69 86 63 90 56 90 C48 90 45 84 45 76 Z"
        fill={color ?? p.fold}
        transform="rotate(-9 50 50)"
      />
    </Svg>
  );
}

/**
 * The full mark on its soft disc — the zero states use this larger, four-colour
 * variant rather than the flat logo.
 */
export function LogoBloom({ size = 132 }: { size?: number }) {
  const p = usePalette();
  const mark = size * 0.59;

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: p.soft,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Svg width={mark} height={mark} viewBox="0 0 100 100">
        <Path
          d="M22 44 C22 34 30 28 42 28 C56 28 70 33 70 43 C70 52 58 58 46 58 C32 58 22 53 22 44 Z"
          fill={p.ink}
          transform="rotate(-9 50 50)"
        />
        <Path
          d="M37.8 15 A5.2 5.2 0 1 1 48.2 15 A5.2 5.2 0 1 1 37.8 15 Z M49.4 16.5 A4.6 4.6 0 1 1 58.6 16.5 A4.6 4.6 0 1 1 49.4 16.5 Z M59.5 20 A4 4 0 1 1 67.5 20 A4 4 0 1 1 59.5 20 Z M67.6 25 A3.4 3.4 0 1 1 74.4 25 A3.4 3.4 0 1 1 67.6 25 Z"
          fill={p.ink}
          transform="rotate(-9 50 50)"
        />
        <Path
          d="M45 70 C45 67 49 65 56 65 C64 65 69 70 69 78 C69 86 63 90 56 90 C48 90 45 84 45 76 Z"
          fill={p.fold}
          transform="rotate(-9 50 50)"
        />
        <Path
          d="M19 18 C19 13 23 10 28 10 C33.5 10 37 13.5 37 19 C37 24 33 26 28 26 C23 26 19 23 19 18 Z"
          fill="#E8A33D"
          transform="rotate(-9 50 50)"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  glow: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
});
