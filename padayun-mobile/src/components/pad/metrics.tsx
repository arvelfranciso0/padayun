import type { ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { Elevation, Radius, SessionTypeColor } from '@/constants/theme';
import type { Session } from '@/data/fixtures';
import { SECTION_ART } from '@/data/images';
import { usePalette } from '@/hooks/use-theme';

import { Card, Kicker, Txt } from './base';
import { Icon } from './icon';
import { MediaCard, Thumb } from './media';

/**
 * Value over label. Plain or ink-gradient — the design uses the gradient tile to
 * mark the one number that matters on Analysis, Adapted and Won't-fit.
 */
export function StatTile({
  value,
  label,
  filled,
  valueColor,
  style,
}: {
  value: string;
  label: string;
  filled?: boolean;
  valueColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();

  const body = (
    <View style={{ gap: 5, padding: 14 }}>
      <Txt role="display" size={19} tracking={-0.6} color={filled ? '#fff' : valueColor ?? p.text}>
        {value}
      </Txt>
      <Txt
        role="mono"
        size={9}
        tracking={1.1}
        color={filled ? 'rgba(255,255,255,0.8)' : p.dim}
        style={{ textTransform: 'uppercase' }}>
        {label}
      </Txt>
    </View>
  );

  if (filled) {
    return (
      <LinearGradient
        {...p.gradientProps}
        style={[{ flex: 1, borderRadius: Radius.sm, ...Elevation.primary }, style]}>
        {body}
      </LinearGradient>
    );
  }

  return <Card style={[{ flex: 1 }, style]}>{body}</Card>;
}

/** Linear percentage bar. Section weights, plan-day load, the minutes track. */
export function Meter({
  value,
  color,
  track,
  height = 6,
}: {
  value: number;
  color?: string;
  track?: string;
  height?: number;
}) {
  const p = usePalette();

  return (
    <View
      style={{
        height,
        borderRadius: 999,
        backgroundColor: track ?? p.soft,
        overflow: 'hidden',
      }}>
      <View
        style={{
          width: `${Math.max(0, Math.min(1, value)) * 100}%`,
          height,
          borderRadius: 999,
          backgroundColor: color ?? p.ink,
        }}
      />
    </View>
  );
}

/**
 * The design draws these as `conic-gradient`, which React Native has no
 * equivalent for — so the sweep is an SVG circle with a dash offset instead.
 */
export function ProgressRing({
  value,
  size = 54,
  stroke = 4,
  color,
  track,
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  children?: React.ReactNode;
}) {
  const p = usePalette();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={track ?? p.soft}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color ?? p.ink}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {children}
    </View>
  );
}

/** A filled pie wedge, from 12 o'clock clockwise. Used by the calendar cells. */
function wedgePath(cx: number, cy: number, r: number, portion: number) {
  const deg = Math.min(0.9999, portion) * 360;
  const rad = ((deg - 90) * Math.PI) / 180;
  const x = cx + r * Math.cos(rad);
  const y = cy + r * Math.sin(rad);
  const large = deg > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${x} ${y} Z`;
}

/**
 * Calendar day. The sweep angle encodes minutes, so a 70-minute night reads
 * heavier than a 30-minute one at a glance.
 */
export function DayCell({
  num,
  minutes,
  state,
  selected,
  today,
  faded,
  label,
  onPress,
}: {
  num: number;
  minutes: number;
  state: 'past' | 'planned' | 'missed' | 'exam' | 'off';
  selected: boolean;
  today: boolean;
  faded: boolean;
  /** What a screen reader says for the day, e.g. "Thursday 24 December, 42 minutes". */
  label?: string;
  onPress: () => void;
}) {
  const p = usePalette();
  const size = 38;
  const portion = Math.min(1, minutes / 70);

  const sweep =
    state === 'missed'
      ? 'rgba(217,99,74,0.20)'
      : state === 'past'
        ? p.ink
        : state === 'planned'
          ? p.soft
          : null;

  const ring = selected ? p.ink : today ? p.text : state === 'missed' ? p.flare : 'transparent';
  const fg =
    state === 'exam'
      ? '#fff'
      : state === 'missed'
        ? p.flare
        : minutes === 0 || state === 'off'
          ? p.dim
          : p.text;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label ?? String(num)}
      accessibilityState={{ selected }}
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: faded ? 0.45 : 1,
      }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        {state === 'exam' ? (
          <Circle cx={size / 2} cy={size / 2} r={size / 2 - 1} fill={p.flare} />
        ) : (
          <>
            {state === 'past' && minutes > 0 ? (
              <Circle cx={size / 2} cy={size / 2} r={size / 2 - 1} fill={p.soft} />
            ) : null}
            {sweep && minutes > 0 ? (
              <Path d={wedgePath(size / 2, size / 2, size / 2 - 1, portion)} fill={sweep} />
            ) : null}
            <Circle cx={size / 2} cy={size / 2} r={size / 2 - 5} fill={p.paper} />
          </>
        )}
        {ring !== 'transparent' ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={size / 2 - 1}
            stroke={ring}
            strokeWidth={selected ? 2.5 : 1.5}
            fill="none"
          />
        ) : null}
      </Svg>
      <Txt role="mono" size={11.5} color={fg}>
        {num}
      </Txt>
    </Pressable>
  );
}

/**
 * The home countdown bars. Per-day height comes from minutes; the states are
 * done / missed / today / off / deadline, and they all sit on the ink panel.
 */
export type RunwayDay = {
  label: string;
  min: number;
  done?: boolean;
  missed?: boolean;
  today?: boolean;
  off?: boolean;
  deadline?: boolean;
};

export function RunwayBar({ days }: { days: RunwayDay[] }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3.5, height: 64 }}>
      {days.map((d, i) => {
        const h = Math.max(5, Math.round((d.min / 70) * 58));

        let bg = 'rgba(255,255,255,0.28)';
        let bd = 'transparent';
        let op = 0.6;

        if (d.off) {
          bg = 'transparent';
          bd = 'rgba(255,255,255,0.35)';
        } else if (d.missed) {
          bg = 'transparent';
          bd = '#F5C9BE';
          op = 1;
        } else if (d.done) {
          bg = '#fff';
          op = 0.85;
        } else if (d.today) {
          bg = '#fff';
          op = 1;
        } else if (d.deadline) {
          bg = '#D9634A';
          bd = '#D9634A';
          op = 1;
        }

        return (
          <View
            key={`${d.label}-${i}`}
            style={{ flex: d.deadline ? 1.5 : 1, alignItems: 'center', gap: 5 }}>
            <View
              style={{
                width: '100%',
                height: h,
                borderRadius: 999,
                backgroundColor: bg,
                borderWidth: 1,
                borderColor: bd,
              }}>
              {d.today ? (
                <View
                  style={{
                    position: 'absolute',
                    left: '50%',
                    marginLeft: -2.5,
                    bottom: -13,
                    width: 5,
                    height: 5,
                    borderRadius: 2.5,
                    backgroundColor: '#fff',
                  }}
                />
              ) : null}
            </View>
            <Txt role="mono" size={8} color="#fff" style={{ opacity: op }}>
              {d.label}
            </Txt>
          </View>
        );
      })}
    </View>
  );
}

/** Rail + dot + rung. The plan timeline and the Adapted change list. */
export function TimelineRow({
  active,
  last,
  children,
}: {
  active?: boolean;
  last?: boolean;
  children: React.ReactNode;
}) {
  const p = usePalette();

  return (
    <View style={{ flexDirection: 'row', gap: 14 }}>
      <View style={{ width: 12, alignItems: 'center' }}>
        <View
          style={{
            width: 10,
            height: 10,
            borderRadius: 5,
            marginTop: 5,
            backgroundColor: active ? p.ink : p.line,
          }}
        />
        {!last ? <View style={{ flex: 1, width: 1.5, backgroundColor: p.line }} /> : null}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 18 }}>{children}</View>
    </View>
  );
}

/**
 * Home carousel card and Tonight list row are the same component. The type
 * colour is fixed by the design: Learn = ink, Practice = text, Review = dim.
 */
export function SessionCard({
  session,
  source,
  variant = 'card',
  status,
  onPress,
}: {
  session: Session;
  /** The picture, when it isn't the session's own section art (a real plan's, from artForSection). */
  source?: ImageSource | number;
  variant?: 'card' | 'row';
  /** Row only: in place of the arrow, e.g. "Done" (ink) or "Waiting to send" (dim). */
  status?: { label: string; tone: 'ink' | 'dim' };
  onPress?: () => void;
}) {
  const p = usePalette();
  const typeColor = p[SessionTypeColor[session.type]];
  const art = source ?? SECTION_ART[session.art];

  if (variant === 'row') {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.92 : 1 })}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 10, paddingRight: 16 }}>
          <Thumb source={art} width={78} height={64} radius={14} />
          <View style={{ flex: 1, gap: 3 }}>
            <Kicker size={9} color={typeColor}>
              {`${session.type} · ${session.min}`}
            </Kicker>
            <Txt role="bodySemi" size={15} lh={19}>
              {session.title}
            </Txt>
            <Txt role="mono" size={10} color={p.dim} numberOfLines={1}>
              {session.src}
            </Txt>
          </View>
          {status ? (
            <View style={{ alignItems: 'center', gap: 2, maxWidth: 72 }}>
              <Icon name="check" size={18} color={status.tone === 'ink' ? p.ink : p.dim} />
              <Txt role="mono" size={9.5} color={status.tone === 'ink' ? p.ink : p.dim} style={{ textAlign: 'center' }}>
                {status.label}
              </Txt>
            </View>
          ) : (
            <Icon name="forward" size={18} color={p.dim} />
          )}
        </Card>
      </Pressable>
    );
  }

  return (
    <MediaCard
      source={art}
      width={196}
      imageHeight={118}
      kicker={`${session.type} · ${session.min}`}
      kickerColor={typeColor}
      title={session.title}
      lines={[session.src]}
      onPress={onPress}
      badge={
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: session.n === 1 ? p.ink : 'rgba(255,255,255,0.85)',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Txt role="mono" size={11.5} color={session.n === 1 ? p.onInk : '#1A1E1C'}>
            {session.n}
          </Txt>
        </View>
      }
    />
  );
}

/** Width-animated dots. Home sessions and the Add-materials sources share these. */
export function CarouselDots({ count, index }: { count: number; index: number }) {
  const p = usePalette();

  return (
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {Array.from({ length: count }).map((_, i) => (
        <View
          key={i}
          style={{
            height: 4,
            width: i === index ? 18 : 6,
            borderRadius: 999,
            backgroundColor: i === index ? p.ink : p.line,
          }}
        />
      ))}
    </View>
  );
}
