import { ActivityIndicator, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { usePalette } from '@/hooks/use-theme';

import { Card, Txt } from './base';
import { GhostButton } from './controls';

/** While a first load is on its way. Later refreshes keep the old data on screen instead. */
export function Loading({ label = 'Loading' }: { label?: string }) {
  const p = usePalette();

  return (
    <View style={{ paddingVertical: 40, alignItems: 'center' }} accessibilityLabel={label}>
      <ActivityIndicator color={p.ink} />
    </View>
  );
}

/**
 * A load that failed: what happened, in the API's words, and what to do next.
 * That is "Try again" unless the caller names something more useful, such as
 * leaving a topic that no longer exists, where trying again can't help.
 */
export function LoadError({
  message,
  onRetry,
  action,
}: {
  message: string;
  onRetry: () => void;
  action?: { label: string; onPress: () => void };
}) {
  const p = usePalette();

  return (
    <Card style={{ marginHorizontal: 20, borderRadius: Radius.lg, padding: 18, gap: 12 }}>
      <Txt size={14} lh={20} color={p.dim} accessibilityRole="alert">
        {message}
      </Txt>
      <GhostButton
        label={action?.label ?? 'Try again'}
        onPress={action?.onPress ?? onRetry}
        // GhostButton fills a row by default; here it is a compact pill.
        style={{ alignSelf: 'flex-start', flex: 0, paddingHorizontal: 20, paddingVertical: 10 }}
      />
    </Card>
  );
}

/**
 * A plan that no longer fits (§2, Won't fit): said plainly, in coral, with
 * the way to the two options. `short` is "1h 20m", as the server's minutes read.
 */
export function WontFitNote({ short, onPress }: { short: string; onPress: () => void }) {
  const p = usePalette();

  return (
    <View
      style={{ marginHorizontal: 20, borderRadius: Radius.sm, backgroundColor: p.flareSoft, padding: 14, gap: 6 }}
      accessibilityRole="summary">
      <Txt role="bodySemi" size={14} color={p.flare}>
        This plan no longer fits
      </Txt>
      <Txt size={13} lh={19} color={p.dim}>
        {`${short} of work has nowhere to go before the deadline. Raise the minutes a night, or cut sections. The deadline stays put.`}
      </Txt>
      <GhostButton label="See the two options" onPress={onPress} />
    </View>
  );
}
