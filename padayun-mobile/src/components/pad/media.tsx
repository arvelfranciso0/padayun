import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Pressable, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Elevation, Radius } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

import { Kicker, Rise, Txt } from './base';
import { Icon, IconButton, type IconName } from './icon';

/* -------------------------------------------------------------------------- */
/* Headers                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Inner-screen header: round back key, centred title with a mono subtitle, and
 * an optional round key on the right. Mirrors the reference's schedule screen.
 */
export function Header({
  title,
  subtitle,
  onBack,
  backIcon = 'back',
  right,
  rightIcon,
  onRight,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backIcon?: IconName;
  right?: React.ReactNode;
  rightIcon?: IconName;
  onRight?: () => void;
}) {
  const p = usePalette();

  return (
    <View
      style={{
        paddingHorizontal: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}>
      <View style={{ width: 44 }}>
        {onBack ? <IconButton name={backIcon} onPress={onBack} accessibilityLabel={backIcon === 'close' ? 'Close' : 'Back'} /> : null}
      </View>
      <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
        <Txt role="display" size={18} tracking={-0.4} numberOfLines={1}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt role="mono" size={10.5} color={p.dim} numberOfLines={1}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      <View style={{ width: 44, alignItems: 'flex-end' }}>
        {right ?? (rightIcon ? <IconButton name={rightIcon} onPress={onRight} /> : null)}
      </View>
    </View>
  );
}

/** Big left-aligned title for the tab roots — "Hello, Mika" weight. */
export function PageTitle({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  const p = usePalette();

  return (
    <View
      style={{
        paddingHorizontal: 22,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
      }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Txt role="display" size={26} tracking={-0.9}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt size={13} color={p.dim}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** Section heading with an optional "See all"-style link on the right. */
export function SectionHead({
  title,
  link,
  onLink,
  meta,
  metaColor,
}: {
  title: string;
  link?: string;
  onLink?: () => void;
  meta?: string;
  metaColor?: string;
}) {
  const p = usePalette();

  return (
    <View
      style={{
        paddingHorizontal: 22,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
      }}>
      <Txt role="display" size={18} tracking={-0.4}>
        {title}
      </Txt>
      {link ? (
        <Pressable onPress={onLink} hitSlop={8}>
          <Txt role="bodySemi" size={13} style={{ textDecorationLine: 'underline' }}>
            {link}
          </Txt>
        </Pressable>
      ) : meta ? (
        <Txt role="mono" size={11.5} color={metaColor ?? p.dim}>
          {meta}
        </Txt>
      ) : null}
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Inputs                                                                     */
/* -------------------------------------------------------------------------- */

/** Pill search field with a round filter key, as on the reference's home. */
export function SearchBar({
  placeholder,
  onPress,
  onFilter,
}: {
  placeholder: string;
  /** Static build: the field opens the place search lives rather than taking input. */
  onPress?: () => void;
  onFilter?: () => void;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="search"
      style={{
        marginHorizontal: 20,
        borderRadius: Radius.pill,
        backgroundColor: p.card,
        paddingLeft: 18,
        paddingRight: 6,
        height: 58,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        ...Elevation.low,
      }}>
      <Icon name="search" size={20} color={p.text} />
      <Txt size={15} color={p.dim} style={{ flex: 1 }} numberOfLines={1}>
        {placeholder}
      </Txt>
      <IconButton name="sliders" variant="ink" size={46} onPress={onFilter ?? onPress} accessibilityLabel="Filter" />
    </Pressable>
  );
}

/**
 * Pill tabs in a horizontal strip. Filled ink when on, card-filled when off.
 * The reference uses this both as a filter row and as a segmented control.
 */
export function PillTabs<T extends string>({
  items,
  value,
  onChange,
  inset = 20,
}: {
  items: readonly T[];
  value: T;
  onChange: (next: T) => void;
  inset?: number;
}) {
  const p = usePalette();

  return (
    <ScrollView
      horizontal
      // Never take spare height: a horizontal row in a short page would stretch its pills.
      style={{ flexGrow: 0 }}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: inset, paddingVertical: 4 }}>
      {items.map((item) => {
        const on = item === value;

        return (
          <Pressable
            key={item}
            onPress={() => onChange(item)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{
              borderRadius: Radius.pill,
              paddingVertical: 11,
              paddingHorizontal: 18,
              backgroundColor: on ? p.ink : p.card,
              borderWidth: on ? 0 : 1,
              borderColor: p.line,
            }}>
            <Txt role={on ? 'bodySemi' : 'bodyMedium'} size={13.5} color={on ? p.onInk : p.text}>
              {item}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/* -------------------------------------------------------------------------- */
/* Pictures                                                                   */
/* -------------------------------------------------------------------------- */

/** A rounded image. Thumbnails in lists, art on session cards. */
export function Thumb({
  source,
  size = 64,
  width,
  height,
  radius = 16,
  style,
}: {
  source: ImageSource | number;
  size?: number;
  width?: number;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const p = usePalette();

  return (
    <View
      style={[
        {
          width: width ?? size,
          height: height ?? size,
          borderRadius: radius,
          overflow: 'hidden',
          backgroundColor: p.soft,
        },
        style,
      ]}>
      <Image source={source} contentFit="cover" style={{ width: '100%', height: '100%' }} />
    </View>
  );
}

/** Small translucent pill that sits on a photo: "EXAM", "12 days", a rating. */
export function GlassPill({
  children,
  tone = 'glass',
}: {
  children: React.ReactNode;
  tone?: 'glass' | 'flare' | 'card';
}) {
  const p = usePalette();
  // Glass is a dark tint, not a light one, so it reads on cream art and dark photos alike.
  const bg =
    tone === 'flare' ? p.flare : tone === 'card' ? p.card : 'rgba(10,25,22,0.6)';

  return (
    <View
      style={{
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderRadius: Radius.pill,
        paddingVertical: 6,
        paddingHorizontal: 11,
        backgroundColor: bg,
        borderWidth: tone === 'glass' ? 1 : 0,
        borderColor: 'rgba(255,255,255,0.28)',
      }}>
      {children}
    </View>
  );
}

/**
 * The reference's hero card: a full-bleed photo with a dark fade at the
 * bottom, a top-right badge, and a glass "See more" bar with a round arrow.
 * `stacked` draws the two cards peeking out behind it.
 */
export function CoverCard({
  source,
  kicker,
  title,
  meta,
  badge,
  cta = 'See plan',
  onPress,
  stacked,
  height = 380,
}: {
  source: ImageSource | number;
  kicker: string;
  title: string;
  meta?: React.ReactNode;
  badge?: React.ReactNode;
  cta?: string;
  onPress?: () => void;
  stacked?: boolean;
  height?: number;
}) {
  const p = usePalette();

  return (
    <View style={{ paddingTop: stacked ? 0 : 0 }}>
      {stacked ? (
        <>
          <View
            style={{
              position: 'absolute',
              left: 34,
              right: 34,
              top: 14,
              bottom: -22,
              borderRadius: Radius.xxl,
              backgroundColor: p.soft,
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: 20,
              right: 20,
              top: 8,
              bottom: -11,
              borderRadius: Radius.xxl,
              backgroundColor: p.fold,
              opacity: 0.35,
            }}
          />
        </>
      ) : null}

      <Pressable
        onPress={onPress}
        style={({ pressed }) => ({
          height,
          borderRadius: Radius.xxl,
          overflow: 'hidden',
          backgroundColor: p.fold,
          opacity: pressed ? 0.96 : 1,
          ...Elevation.low,
        })}>
        <Image source={source} contentFit="cover" style={{ position: 'absolute', width: '100%', height: '100%' }} />
        {/* Strong enough for white type over the cream section art, not just dark photos. */}
        <LinearGradient
          colors={['rgba(10,25,22,0.18)', 'rgba(10,25,22,0)', 'rgba(10,25,22,0.62)', 'rgba(10,25,22,0.92)']}
          locations={[0, 0.2, 0.45, 1]}
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
        />

        <View style={{ flex: 1, padding: 16, justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>{badge}</View>

          <View style={{ gap: 14 }}>
            <View style={{ gap: 5, paddingHorizontal: 4 }}>
              <Txt role="mono" size={10.5} tracking={1.4} color="rgba(255,255,255,0.85)" style={{ textTransform: 'uppercase' }}>
                {kicker}
              </Txt>
              <Txt role="display" size={26} lh={30} tracking={-0.8} color="#fff">
                {title}
              </Txt>
              {meta}
            </View>

            <View
              style={{
                borderRadius: Radius.pill,
                backgroundColor: 'rgba(255,255,255,0.22)',
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.35)',
                height: 58,
                paddingLeft: 22,
                paddingRight: 6,
                flexDirection: 'row',
                alignItems: 'center',
              }}>
              <Txt role="bodySemi" size={15} color="#fff" style={{ flex: 1, textAlign: 'center', paddingLeft: 40 }}>
                {cta}
              </Txt>
              <View
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 23,
                  backgroundColor: '#fff',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <Icon name="forward" size={20} color="#1A1E1C" />
              </View>
            </View>
          </View>
        </View>
      </Pressable>
    </View>
  );
}

/**
 * Image-topped card for horizontal rows — "Upcoming tours" in the reference,
 * upcoming sessions and topics here.
 */
export function MediaCard({
  source,
  title,
  lines,
  kicker,
  kickerColor,
  footer,
  badge,
  onPress,
  width = 230,
  imageHeight = 150,
}: {
  source: ImageSource | number;
  title: string;
  lines?: string[];
  kicker?: string;
  kickerColor?: string;
  footer?: React.ReactNode;
  badge?: React.ReactNode;
  onPress?: () => void;
  width?: number | `${number}%`;
  imageHeight?: number;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        borderRadius: Radius.md,
        backgroundColor: p.card,
        padding: 8,
        opacity: pressed ? 0.92 : 1,
        ...Elevation.low,
      })}>
      <View style={{ height: imageHeight, borderRadius: 18, overflow: 'hidden', backgroundColor: p.soft }}>
        <Image source={source} contentFit="cover" style={{ width: '100%', height: '100%' }} />
        {badge ? <View style={{ position: 'absolute', top: 10, right: 10 }}>{badge}</View> : null}
      </View>

      <View style={{ paddingHorizontal: 8, paddingTop: 12, paddingBottom: 6, gap: 4 }}>
        {kicker ? (
          <Kicker size={9.5} color={kickerColor}>
            {kicker}
          </Kicker>
        ) : null}
        <Txt role="display" size={15.5} lh={20} tracking={-0.3} numberOfLines={2}>
          {title}
        </Txt>
        {lines?.map((line) => (
          <Txt key={line} role="mono" size={10.5} color={p.dim} numberOfLines={1}>
            {line}
          </Txt>
        ))}
        {footer ? <View style={{ marginTop: 6 }}>{footer}</View> : null}
      </View>
    </Pressable>
  );
}

/* -------------------------------------------------------------------------- */
/* Layout                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Photo hero with a rounded sheet sliding up over it — the reference's detail
 * screen. Round keys float over the photo; `footer` pins a CTA to the bottom.
 */
export function HeroScreen({
  source,
  heroHeight = 320,
  onBack,
  backIcon = 'back',
  right,
  overlay,
  footer,
  children,
}: {
  source: ImageSource | number;
  heroHeight?: number;
  onBack?: () => void;
  backIcon?: IconName;
  right?: React.ReactNode;
  /** Drawn over the bottom of the photo, above the sheet edge. */
  overlay?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const p = usePalette();
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      <Rise style={{ flex: 1 }}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: footer ? 130 + insets.bottom : 28 + insets.bottom }}>
          <View style={{ height: heroHeight + 34, backgroundColor: p.fold }}>
            <Image source={source} contentFit="cover" style={{ width: '100%', height: '100%' }} />
            {/* With text on the photo the bottom fade has to carry it; without, keep the photo clean. */}
            <LinearGradient
              colors={
                overlay
                  ? ['rgba(10,25,22,0.35)', 'rgba(10,25,22,0)', 'rgba(10,25,22,0.85)']
                  : ['rgba(10,25,22,0.35)', 'rgba(10,25,22,0)', 'rgba(10,25,22,0.25)']
              }
              locations={overlay ? [0, 0.25, 1] : [0, 0.35, 1]}
              style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
            />
            {overlay ? (
              <View style={{ position: 'absolute', left: 22, right: 22, bottom: 52 }}>{overlay}</View>
            ) : null}
          </View>

          <View
            style={{
              marginTop: -34,
              borderTopLeftRadius: Radius.xxl,
              borderTopRightRadius: Radius.xxl,
              backgroundColor: p.paper,
              paddingTop: 10,
              gap: 20,
            }}>
            <View
              style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 999, backgroundColor: p.line }}
            />
            {children}
          </View>
        </ScrollView>

        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: insets.top + 8,
            left: 20,
            right: 20,
            flexDirection: 'row',
            justifyContent: 'space-between',
          }}>
          {onBack ? <IconButton name={backIcon} variant="card" onPress={onBack} accessibilityLabel={backIcon === 'close' ? 'Close' : 'Back'} /> : <View />}
          {right}
        </View>

        {footer ? <StickyFooter>{footer}</StickyFooter> : null}
      </Rise>
    </View>
  );
}

/** Pins its children to the bottom edge over a paper fade, like "Book a tour". */
export function StickyFooter({ children }: { children: React.ReactNode }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
      <LinearGradient
        pointerEvents="none"
        colors={[`${p.paper}00`, p.paper]}
        locations={[0, 0.45]}
        style={{ position: 'absolute', left: 0, right: 0, top: -30, bottom: 0 }}
      />
      <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 14, gap: 10 }}>
        {children}
      </View>
    </View>
  );
}

/**
 * Paper screen with a fixed header row and an optional pinned footer. Most
 * inner screens are this; the tab roots pass `tabInset` to clear the bar.
 */
export function PageScreen({
  header,
  footer,
  tabInset,
  scroll = true,
  contentStyle,
  children,
}: {
  header?: React.ReactNode;
  footer?: React.ReactNode;
  tabInset?: boolean;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const p = usePalette();
  const bottomPad = (footer ? 120 : 28) + (tabInset ? 104 : 0);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.paper }} edges={['top']}>
      <Rise style={{ flex: 1 }}>
        {header ? <View style={{ paddingTop: 8, paddingBottom: 14 }}>{header}</View> : null}
        {scroll ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[{ paddingBottom: bottomPad, gap: 22, flexGrow: 1 }, contentStyle]}>
            {children}
          </ScrollView>
        ) : (
          <View style={[{ flex: 1, paddingBottom: bottomPad }, contentStyle]}>{children}</View>
        )}
        {footer ? <StickyFooter>{footer}</StickyFooter> : null}
      </Rise>
    </SafeAreaView>
  );
}

/* -------------------------------------------------------------------------- */
/* Accordion                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The reference's day card: thumbnail, kicker, title, chevron; tap to open the
 * body. It opens without animation — the motion system is the entry rise only.
 */
export function AccordionCard({
  source,
  kicker,
  kickerColor,
  title,
  aside,
  initiallyOpen,
  tone = 'card',
  children,
}: {
  source?: ImageSource | number;
  kicker: string;
  kickerColor?: string;
  title: string;
  aside?: React.ReactNode;
  initiallyOpen?: boolean;
  /** `rest` is the dashed, image-less variant for rest days. */
  tone?: 'card' | 'rest';
  children?: React.ReactNode;
}) {
  const p = usePalette();
  const [open, setOpen] = useState(Boolean(initiallyOpen));
  const canOpen = Boolean(children);

  return (
    <View
      style={{
        marginHorizontal: 20,
        borderRadius: Radius.md,
        backgroundColor: tone === 'rest' ? 'transparent' : open ? p.card : p.card,
        borderWidth: tone === 'rest' ? 1 : 1,
        borderStyle: tone === 'rest' ? 'dashed' : 'solid',
        borderColor: open ? 'transparent' : p.line,
        padding: 10,
        ...(open ? Elevation.low : null),
      }}>
      <Pressable
        onPress={canOpen ? () => setOpen((o) => !o) : undefined}
        accessibilityRole={canOpen ? 'button' : undefined}
        accessibilityState={canOpen ? { expanded: open } : undefined}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {source ? (
          <Thumb source={source} width={86} height={64} radius={14} />
        ) : (
          <View
            style={{
              width: 86,
              height: 64,
              borderRadius: 14,
              backgroundColor: p.soft,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Icon name="moon" size={22} color={p.ink} />
          </View>
        )}
        <View style={{ flex: 1, gap: 3 }}>
          <Txt role="mono" size={10.5} color={kickerColor ?? p.dim}>
            {kicker}
          </Txt>
          <Txt role="bodySemi" size={15} lh={20} numberOfLines={2}>
            {title}
          </Txt>
        </View>
        {aside}
        {canOpen ? <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={p.text} /> : null}
      </Pressable>

      {open && children ? <View style={{ paddingTop: 14, paddingHorizontal: 6, paddingBottom: 6, gap: 12 }}>{children}</View> : null}
    </View>
  );
}

/** Label-over-text pair inside an open accordion: "Morning / Arrive in Rio…". */
export function DetailLine({
  label,
  text,
  aside,
  labelColor,
}: {
  label: string;
  text: string;
  aside?: string;
  labelColor?: string;
}) {
  const p = usePalette();

  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt role="mono" size={10} tracking={0.6} color={labelColor ?? p.dim}>
          {label}
        </Txt>
        <Txt size={14.5} lh={20}>
          {text}
        </Txt>
      </View>
      {aside ? (
        <Txt role="mono" size={10.5} color={p.dim} style={{ paddingTop: 2 }}>
          {aside}
        </Txt>
      ) : null}
    </View>
  );
}
