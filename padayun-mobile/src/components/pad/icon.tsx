import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { Elevation } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

/**
 * A small stroke icon set drawn with react-native-svg, so the project doesn't
 * need an icon font. Every glyph sits on a 24×24 grid with a 1.8 stroke.
 */
export type IconName =
  | 'home'
  | 'moon'
  | 'calendar'
  | 'grid'
  | 'search'
  | 'sliders'
  | 'back'
  | 'forward'
  | 'arrow'
  | 'close'
  | 'chevron-down'
  | 'chevron-up'
  | 'clock'
  | 'plus'
  | 'minus'
  | 'check'
  | 'book'
  | 'file'
  | 'flame'
  | 'link'
  | 'camera'
  | 'slides'
  | 'scan'
  | 'text'
  | 'logout'
  | 'trash'
  | 'shield'
  | 'key'
  | 'image'
  | 'bell'
  | 'help'
  | 'info'
  | 'more';

export function Icon({
  name,
  size = 22,
  color,
  stroke = 1.8,
}: {
  name: IconName;
  size?: number;
  color?: string;
  stroke?: number;
}) {
  const p = usePalette();
  const c = color ?? p.text;
  const common = {
    stroke: c,
    strokeWidth: stroke,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'home' ? (
        <>
          <Path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" {...common} />
        </>
      ) : null}
      {name === 'moon' ? <Path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" {...common} /> : null}
      {name === 'calendar' ? (
        <>
          <Rect x={4} y={5.5} width={16} height={14.5} rx={3} {...common} />
          <Path d="M8 3.5v4M16 3.5v4M4 10.5h16" {...common} />
        </>
      ) : null}
      {name === 'grid' ? (
        <>
          <Circle cx={7.5} cy={7.5} r={2.2} {...common} />
          <Circle cx={16.5} cy={7.5} r={2.2} {...common} />
          <Circle cx={7.5} cy={16.5} r={2.2} {...common} />
          <Circle cx={16.5} cy={16.5} r={2.2} {...common} />
        </>
      ) : null}
      {name === 'search' ? (
        <>
          <Circle cx={11} cy={11} r={6.5} {...common} />
          <Path d="m16 16 4 4" {...common} />
        </>
      ) : null}
      {name === 'sliders' ? (
        <>
          <Path d="M5 8h8M17 8h2M5 16h2M11 16h8" {...common} />
          <Circle cx={15} cy={8} r={2} {...common} />
          <Circle cx={9} cy={16} r={2} {...common} />
        </>
      ) : null}
      {name === 'back' ? <Path d="M14.5 6 8.5 12l6 6" {...common} /> : null}
      {name === 'forward' ? <Path d="m9.5 6 6 6-6 6" {...common} /> : null}
      {name === 'arrow' ? <Path d="M5 12h14M13 6l6 6-6 6" {...common} /> : null}
      {name === 'close' ? <Path d="M6.5 6.5l11 11M17.5 6.5l-11 11" {...common} /> : null}
      {name === 'chevron-down' ? <Path d="m6.5 9.5 5.5 5.5 5.5-5.5" {...common} /> : null}
      {name === 'chevron-up' ? <Path d="m6.5 14.5 5.5-5.5 5.5 5.5" {...common} /> : null}
      {name === 'clock' ? (
        <>
          <Circle cx={12} cy={12} r={8} {...common} />
          <Path d="M12 7.5V12l3 2" {...common} />
        </>
      ) : null}
      {name === 'plus' ? <Path d="M12 5v14M5 12h14" {...common} /> : null}
      {name === 'minus' ? <Path d="M5 12h14" {...common} /> : null}
      {name === 'check' ? <Path d="m5.5 12.5 4 4 9-9" {...common} /> : null}
      {name === 'book' ? (
        <>
          <Path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v15H5.5A1.5 1.5 0 0 0 4 20.5z" {...common} />
          <Path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v15h5.5a1.5 1.5 0 0 1 1.5 1.5z" {...common} />
        </>
      ) : null}
      {name === 'file' ? (
        <>
          <Path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z" {...common} />
          <Path d="M14 3.5V8h4" {...common} />
        </>
      ) : null}
      {name === 'flame' ? (
        <Path d="M12 20.5c-3.6 0-6-2.4-6-5.6 0-3.6 3-5.2 3.6-9.4C12.4 7.3 14 9.6 14 12c1-.6 1.6-1.6 1.8-2.6 1.4 1.4 2.2 3.3 2.2 5.4 0 3.3-2.4 5.7-6 5.7z" {...common} />
      ) : null}
      {name === 'link' ? (
        <>
          <Path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" {...common} />
          <Path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" {...common} />
        </>
      ) : null}
      {name === 'camera' ? (
        <>
          <Path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" {...common} />
          <Circle cx={12} cy={13} r={3.2} {...common} />
        </>
      ) : null}
      {name === 'slides' ? (
        <>
          <Rect x={3.5} y={4.5} width={17} height={11.5} rx={2} {...common} />
          <Path d="M12 16v3.5M8.5 19.5h7M7.5 12.5l3-3 2 2 3-3" {...common} />
        </>
      ) : null}
      {name === 'scan' ? (
        <>
          <Path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" {...common} />
          <Path d="M8 10h8M8 14h5" {...common} />
        </>
      ) : null}
      {name === 'text' ? <Path d="M5 6.5h14M5 11h14M5 15.5h9M5 20h6" {...common} /> : null}
      {name === 'logout' ? (
        <>
          <Path d="M14 4.5H7A1.5 1.5 0 0 0 5.5 6v12A1.5 1.5 0 0 0 7 19.5h7" {...common} />
          <Path d="M11 12h9M16.5 8l3.5 4-3.5 4" {...common} />
        </>
      ) : null}
      {name === 'trash' ? (
        <>
          <Path d="M4.5 7h15M10 7V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" {...common} />
          <Path d="M6.5 7l.8 11.5A1.5 1.5 0 0 0 8.8 20h6.4a1.5 1.5 0 0 0 1.5-1.5L17.5 7M10.5 11v5M13.5 11v5" {...common} />
        </>
      ) : null}
      {name === 'shield' ? (
        <>
          <Path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6z" {...common} />
          <Path d="m9 12 2.2 2.2L15.5 10" {...common} />
        </>
      ) : null}
      {name === 'key' ? (
        <>
          <Circle cx={8} cy={15} r={4} {...common} />
          <Path d="M10.9 12.1 19 4M15.5 7.5l2.5 2.5M17.5 5.5 20 8" {...common} />
        </>
      ) : null}
      {name === 'image' ? (
        <>
          <Rect x={3.5} y={4.5} width={17} height={15} rx={3} {...common} />
          <Circle cx={9} cy={9.5} r={1.6} {...common} />
          <Path d="m4 17 5-4.5 3.5 3 3-2.5L20 17" {...common} />
        </>
      ) : null}
      {name === 'bell' ? (
        <>
          <Path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" {...common} />
          <Path d="M10 20.5a2 2 0 0 0 4 0" {...common} />
        </>
      ) : null}
      {name === 'help' ? (
        <>
          <Circle cx={12} cy={12} r={8.5} {...common} />
          <Path d="M9.6 9.6a2.5 2.5 0 0 1 4.8.9c0 1.6-2.4 2-2.4 3.5" {...common} />
          <Circle cx={12} cy={16.9} r={0.9} fill={c} />
        </>
      ) : null}
      {name === 'info' ? (
        <>
          <Circle cx={12} cy={12} r={8.5} {...common} />
          <Path d="M12 11v5.5" {...common} />
          <Circle cx={12} cy={7.9} r={0.9} fill={c} />
        </>
      ) : null}
      {name === 'more' ? (
        <>
          <Circle cx={6} cy={12} r={1.2} fill={c} />
          <Circle cx={12} cy={12} r={1.2} fill={c} />
          <Circle cx={18} cy={12} r={1.2} fill={c} />
        </>
      ) : null}
    </Svg>
  );
}

/**
 * The round icon button the reference uses everywhere.
 * - `card`: white disc with the soft shadow (headers on paper, heroes)
 * - `glass`: translucent disc for sitting on top of a photo
 * - `ink`: jade-filled (the arrow on media cards, the filter key)
 * - `light`: white disc with ink glyph, for use on an ink surface
 */
export function IconButton({
  name,
  onPress,
  variant = 'card',
  size = 44,
  iconSize,
  color,
  style,
  accessibilityLabel,
}: {
  name: IconName;
  onPress?: () => void;
  variant?: 'card' | 'glass' | 'ink' | 'light';
  size?: number;
  iconSize?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const p = usePalette();

  const skin: ViewStyle =
    variant === 'glass'
      ? { backgroundColor: 'rgba(255,255,255,0.28)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)' }
      : variant === 'ink'
        ? { backgroundColor: p.ink }
        : variant === 'light'
          ? { backgroundColor: '#FFFFFF' }
          : { backgroundColor: p.card, ...Elevation.low };

  const glyph =
    color ??
    (variant === 'glass' ? '#FFFFFF' : variant === 'ink' ? p.onInk : variant === 'light' ? p.fold : p.text);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? name}
      hitSlop={6}
      style={({ pressed }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.75 : 1,
        },
        skin,
        style,
      ]}>
      <View pointerEvents="none">
        <Icon name={name} size={iconSize ?? size * 0.46} color={glyph} />
      </View>
    </Pressable>
  );
}
