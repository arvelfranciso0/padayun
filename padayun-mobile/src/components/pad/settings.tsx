import { Children, isValidElement } from 'react';
import { Pressable, Switch, View } from 'react-native';

import { Elevation, Radius } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

import { Txt } from './base';
import { Icon, type IconName } from './icon';
import { SectionHead } from './media';

/** A titled card of rows, separated by hairlines. */
export function SettingsGroup({
  title,
  inset = 66,
  children,
}: {
  title: string;
  /** Where the hairline between rows starts: past the icon disc by default, 16 for text-only rows. */
  inset?: number;
  children: React.ReactNode;
}) {
  const p = usePalette();
  // Children.toArray drops null rows, so a conditional row never leaves a stray hairline.
  const rows = Children.toArray(children);

  return (
    <View style={{ gap: 10 }}>
      <SectionHead title={title} />
      <View style={{ marginHorizontal: 20, borderRadius: Radius.md, backgroundColor: p.card, ...Elevation.low }}>
        {rows.map((row, i) => (
          <View key={isValidElement(row) && row.key != null ? row.key : i}>
            {i > 0 ? <View style={{ height: 1, backgroundColor: p.line, marginLeft: inset }} /> : null}
            {row}
          </View>
        ))}
      </View>
    </View>
  );
}

export function SettingsRow({
  icon,
  mark,
  label,
  value,
  chevron,
  onPress,
  action,
}: {
  icon?: IconName;
  /** A letter in the disc instead of an icon — used for sign-in providers. */
  mark?: string;
  label: string;
  value?: string;
  chevron?: boolean;
  onPress?: () => void;
  action?: { text: string; onPress: () => void; primary?: boolean };
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 13,
        paddingHorizontal: 14,
        opacity: pressed ? 0.75 : 1,
      })}>
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 19,
          backgroundColor: p.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {mark ? (
          <Txt role="display" size={15} color={p.ink}>
            {mark}
          </Txt>
        ) : icon ? (
          <Icon name={icon} size={19} color={p.ink} />
        ) : null}
      </View>

      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt role="bodySemi" size={14.5}>
          {label}
        </Txt>
        {value ? (
          <Txt size={12.5} color={p.dim} numberOfLines={1}>
            {value}
          </Txt>
        ) : null}
      </View>

      {action ? (
        <Pressable
          onPress={action.onPress}
          hitSlop={6}
          style={{
            flexShrink: 0,
            borderRadius: Radius.pill,
            paddingVertical: 8,
            paddingHorizontal: 14,
            backgroundColor: action.primary ? p.ink : 'transparent',
            borderWidth: action.primary ? 0 : 1,
            borderColor: p.line,
          }}>
          <Txt role="bodySemi" size={12.5} color={action.primary ? p.onInk : p.text}>
            {action.text}
          </Txt>
        </Pressable>
      ) : null}

      {chevron ? <Icon name="forward" size={18} color={p.dim} /> : null}
    </Pressable>
  );
}

/** The icon disc every settings row starts with. */
function RowIcon({ icon, dim }: { icon: IconName; dim?: boolean }) {
  const p = usePalette();

  return (
    <View
      style={{
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: p.soft,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: dim ? 0.5 : 1,
      }}>
      <Icon name={icon} size={19} color={p.ink} />
    </View>
  );
}

/** A row with a switch. The whole row toggles, not just the switch. */
export function SettingsToggle({
  icon,
  label,
  note,
  value,
  onValueChange,
  disabled,
}: {
  icon: IconName;
  label: string;
  /** What this setting actually does, in one line. */
  note?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const p = usePalette();

  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={note}
      accessibilityState={{ checked: value, disabled }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 13,
        paddingHorizontal: 14,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}>
      <RowIcon icon={icon} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Txt role="bodySemi" size={14.5}>
          {label}
        </Txt>
        {note ? (
          <Txt size={12.5} lh={17} color={p.dim}>
            {note}
          </Txt>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ true: p.ink, false: p.line }}
        ios_backgroundColor={p.line}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      />
    </Pressable>
  );
}
