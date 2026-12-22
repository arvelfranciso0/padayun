import { LinearGradient } from 'expo-linear-gradient';
import {
  Pressable,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { Elevation, Radius } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

import { Kicker, LogoBloom, Txt } from './base';
import { Icon } from './icon';

/**
 * The pill CTA. The disabled copy carries meaning in this design — "Pick one to
 * continue", "Choose an option" — so `disabled` changes the label, not just the
 * fill, at every call site.
 */
export function PrimaryButton({
  label,
  onPress,
  disabled,
  tone = 'ink',
  style,
}: {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  /** `plain`: text-coloured, for a serious action that must not look encouraged (delete account). */
  tone?: 'ink' | 'flare' | 'plain';
  style?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();

  const inner = (
    <Txt
      role="display"
      size={15.5}
      color={disabled ? p.dim : tone === 'plain' ? p.paper : '#fff'}
      style={{ textAlign: 'center' }}>
      {label}
    </Txt>
  );

  const shape: ViewStyle = {
    borderRadius: Radius.pill,
    paddingVertical: 18,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  };

  if (disabled) {
    return (
      <View style={[shape, { backgroundColor: p.soft }, style]}>
        {inner}
      </View>
    );
  }

  if (tone === 'plain') {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        style={({ pressed }) => [shape, { backgroundColor: p.text, opacity: pressed ? 0.85 : 1 }, style]}>
        {inner}
      </Pressable>
    );
  }

  if (tone === 'flare') {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [
          shape,
          { backgroundColor: p.flare, opacity: pressed ? 0.9 : 1, ...Elevation.primary },
          style,
        ]}>
        {inner}
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.92 : 1, ...Elevation.primary }, style]}>
      <LinearGradient {...p.gradientProps} style={shape}>
        {inner}
      </LinearGradient>
    </Pressable>
  );
}

/** Outline pill. Used for the secondary auth providers and icon actions. */
export function GhostButton({
  label,
  onPress,
  style,
}: {
  label: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        {
          flex: 1,
          borderRadius: Radius.pill,
          borderWidth: 1,
          borderColor: p.line,
          backgroundColor: p.card,
          paddingVertical: 15,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.8 : 1,
        },
        style,
      ]}>
      <Txt role="bodyMedium">{label}</Txt>
    </Pressable>
  );
}

/** Round outline button — the carousel arrows and the calendar shortcut. */
export function RoundButton({
  glyph,
  onPress,
  size = 30,
  color,
}: {
  glyph: string;
  onPress?: () => void;
  size?: number;
  color?: string;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: p.line,
        backgroundColor: p.card,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}>
      <Txt role="mono" size={size * 0.42} color={color ?? p.text}>
        {glyph}
      </Txt>
    </Pressable>
  );
}

/**
 * Card that fills with the ink gradient when chosen. Topic kinds, confidence
 * levels, subscription plans and the Won't-fit options are all this component.
 */
export function SelectableCard({
  selected,
  onPress,
  children,
  tone = 'ink',
  style,
}: {
  selected: boolean;
  onPress?: () => void;
  children: React.ReactNode;
  /** `flare` is the warm variant the two low confidence levels use. */
  tone?: 'ink' | 'flare';
  style?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();

  const shape: ViewStyle = {
    borderRadius: Radius.sm,
    padding: 15,
    justifyContent: 'center',
  };

  if (selected && tone === 'ink') {
    return (
      <Pressable onPress={onPress} style={[{ ...Elevation.primary }, style]}>
        <LinearGradient {...p.gradientProps} style={shape}>
          {children}
        </LinearGradient>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={[
        shape,
        selected
          ? { backgroundColor: p.flare, ...Elevation.primary }
          : { backgroundColor: p.card, borderWidth: 1, borderColor: p.line, ...Elevation.low },
        style,
      ]}>
      {children}
    </Pressable>
  );
}

/** Outline pill that fills when on. Hard-tags, concept chips, empty-state tabs. */
export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress?: () => void;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{
        borderRadius: Radius.pill,
        borderWidth: selected ? 0 : 1,
        borderColor: p.line,
        backgroundColor: selected ? p.ink : p.card,
        paddingVertical: 11,
        paddingHorizontal: 16,
      }}>
      <Txt role={selected ? 'bodySemi' : 'bodyMedium'} size={13.5} color={selected ? p.onInk : p.text}>
        {label}
      </Txt>
    </Pressable>
  );
}

/**
 * − / + in steps of 5, clamped 10–120. The same control appears on Create step
 * 3 as a slider card and on Analysis as a compact inline row.
 */
export function MinutesStepper({
  minutes,
  onChange,
  title,
  note,
  variant = 'slider',
}: {
  minutes: number;
  onChange: (next: number) => void;
  title: string;
  note?: string;
  variant?: 'slider' | 'inline';
}) {
  const p = usePalette();
  const pct = ((minutes - 10) / 110) * 100;

  const step = (delta: number) => onChange(Math.max(10, Math.min(120, minutes + delta)));

  if (variant === 'inline') {
    return (
      <View
        style={{
          borderRadius: Radius.md,
          paddingVertical: 15,
          paddingHorizontal: 18,
          backgroundColor: p.card,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          ...Elevation.low,
        }}>
        {/* The text block takes the leftover width and wraps; the stepper never shrinks. */}
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Txt role="bodySemi" size={14}>
            {title}
          </Txt>
          {note ? (
            <Txt role="mono" size={10.5} lh={15} color={p.dim}>
              {note}
            </Txt>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <StepKey icon="minus" size={34} onPress={() => step(-5)} disabled={minutes <= 10} />
          <Txt role="mono" size={13} numberOfLines={1} style={{ width: 58, textAlign: 'center' }}>
            {minutes} min
          </Txt>
          <StepKey icon="plus" size={34} onPress={() => step(5)} disabled={minutes >= 120} />
        </View>
      </View>
    );
  }

  return (
    <View
      style={{
        borderRadius: Radius.xl,
        padding: 20,
        backgroundColor: p.card,
        gap: 14,
        ...Elevation.low,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Txt role="bodySemi" size={14.5}>
          {title}
        </Txt>
        <Txt role="display" size={22} color={p.ink}>
          {minutes} min
        </Txt>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <StepKey icon="minus" size={40} onPress={() => step(-5)} disabled={minutes <= 10} />
        <View
          style={{
            flex: 1,
            height: 6,
            borderRadius: 999,
            backgroundColor: p.soft,
            overflow: 'hidden',
          }}>
          <View style={{ width: `${pct}%`, height: 6, borderRadius: 999, backgroundColor: p.ink }} />
        </View>
        <StepKey icon="plus" size={40} onPress={() => step(5)} disabled={minutes >= 120} />
      </View>

      {note ? (
        <Txt size={12.5} color={p.dim}>
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

export function StepKey({
  icon,
  onPress,
  disabled,
  size = 40,
  label,
}: {
  icon: 'plus' | 'minus' | 'back' | 'forward';
  /** Screen-reader label; defaults to the minutes wording the stepper uses. Required for back and forward. */
  label?: string;
  onPress: () => void;
  disabled: boolean;
  size?: number;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label ?? (icon === 'plus' ? 'Five more minutes' : 'Five fewer minutes')}
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: p.soft,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}>
      <Icon name={icon} size={size * 0.45} color={p.ink} stroke={2.2} />
    </Pressable>
  );
}

/** Analysis section rows: strike through on drop, restore on tap. */
export function ListRowToggle({
  name,
  meta,
  weight,
  dropped,
  onToggle,
}: {
  name: string;
  meta: string;
  weight: number;
  dropped: boolean;
  onToggle: () => void;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onToggle}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 13,
        opacity: dropped ? 0.45 : 1,
      }}>
      <View style={{ flex: 1, gap: 6 }}>
        <Txt size={14.5} style={dropped ? { textDecorationLine: 'line-through' } : undefined}>
          {name}
        </Txt>
        <View style={{ height: 4, borderRadius: 999, backgroundColor: p.soft, overflow: 'hidden' }}>
          <View
            style={{
              width: `${weight * 100}%`,
              height: 4,
              borderRadius: 999,
              backgroundColor: p.ink,
            }}
          />
        </View>
      </View>

      <Txt role="mono" size={10.5} color={p.dim}>
        {meta}
      </Txt>

      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          borderWidth: 1,
          borderColor: p.line,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Txt role="mono" size={12} color={dropped ? p.ink : p.dim}>
          {dropped ? '+' : '×'}
        </Txt>
      </View>
    </Pressable>
  );
}

/** Kicker / head / body / CTA. All three zero states are this. */
export function EmptyState({
  kicker,
  head,
  body,
  cta,
  onPress,
  disabled,
}: {
  kicker: string;
  head: string;
  body: string;
  cta: string;
  onPress?: () => void;
  /** When the next step isn't available yet; the label says why. */
  disabled?: boolean;
}) {
  const p = usePalette();

  return (
    <View style={{ alignItems: 'center', gap: 22, paddingHorizontal: 22 }}>
      <LogoBloom />
      <Kicker style={{ letterSpacing: 1.4 }}>{kicker}</Kicker>
      <Txt role="display" size={29} tracking={-1.1} lh={33} style={{ textAlign: 'center' }}>
        {head}
      </Txt>
      <Txt size={15.5} lh={23} color={p.dim} style={{ textAlign: 'center', maxWidth: 300 }}>
        {body}
      </Txt>
      <PrimaryButton label={cta} onPress={onPress} disabled={disabled} style={{ alignSelf: 'stretch' }} />
    </View>
  );
}
