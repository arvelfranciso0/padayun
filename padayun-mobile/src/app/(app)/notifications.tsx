import { View } from 'react-native';

import { Header, Icon, PageScreen, SettingsGroup, SettingsToggle, StepKey, Txt } from '@/components/pad';
import {
  formatTime,
  REMINDER_STEP,
  shiftReminder,
  updateNotificationPrefs,
  useNotificationPrefs,
} from '@/data/notifications';
import { usePalette } from '@/hooks/use-theme';
import { goBack } from '@/lib/navigation';

/**
 * Notification settings. Each switch says exactly what it sends and when.
 * None of them can change the plan: they only decide whether you're told.
 */
export default function Notifications() {
  const p = usePalette();
  const prefs = useNotificationPrefs();
  const set = updateNotificationPrefs;

  return (
    <PageScreen header={<Header title="Notifications" onBack={() => goBack('/account')} />} contentStyle={{ gap: 24 }}>
      <SettingsGroup title="Tonight’s session">
        <SettingsToggle
          icon="bell"
          label="Study reminder"
          note="A nudge when it’s time for tonight’s session. Skipped on rest days."
          value={prefs.reminder}
          onValueChange={(reminder) => set({ reminder })}
        />
        <ReminderTime
          at={prefs.reminderAt}
          disabled={!prefs.reminder}
          onShift={(steps) => set({ reminderAt: shiftReminder(prefs.reminderAt, steps) })}
        />
      </SettingsGroup>

      <SettingsGroup title="Your plan">
        <SettingsToggle
          icon="calendar"
          label="Missed a night"
          note="The next morning, so you know tonight carries it."
          value={prefs.missed}
          onValueChange={(missed) => set({ missed })}
        />
        <SettingsToggle
          icon="sliders"
          label="Plan changes"
          note="When a rating moves, pushes or adds a session."
          value={prefs.adapted}
          onValueChange={(adapted) => set({ adapted })}
        />
        <SettingsToggle
          icon="file"
          label="Materials ready"
          note="When your files finish analysing, or one needs a fix."
          value={prefs.materials}
          onValueChange={(materials) => set({ materials })}
        />
        <SettingsToggle
          icon="flame"
          label="Deadline countdown"
          note="7, 3 and 1 day before each deadline."
          value={prefs.deadline}
          onValueChange={(deadline) => set({ deadline })}
        />
      </SettingsGroup>

      <SettingsGroup title="Subscription">
        <SettingsToggle
          icon="check"
          label="Trial ending"
          note="3 days before your free trial ends."
          value={prefs.trial}
          onValueChange={(trial) => set({ trial })}
        />
      </SettingsGroup>

      <Txt size={12.5} lh={18} color={p.dim} style={{ paddingHorizontal: 22, marginTop: -8 }}>
        Turning these off never changes your plan. A missed night is still carried to the next one.
      </Txt>
    </PageScreen>
  );
}

/** "Remind me at 8:00 PM" with − / + in 15-minute steps. */
function ReminderTime({ at, disabled, onShift }: { at: number; disabled: boolean; onShift: (steps: number) => void }) {
  const p = usePalette();

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 13,
        paddingHorizontal: 14,
        opacity: disabled ? 0.5 : 1,
      }}>
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 19,
          backgroundColor: p.soft,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Icon name="clock" size={19} color={p.ink} />
      </View>
      <Txt role="bodySemi" size={14.5} style={{ flex: 1, minWidth: 0 }}>
        Remind me at
      </Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        <StepKey
          icon="minus"
          size={32}
          disabled={disabled}
          label={`${REMINDER_STEP} minutes earlier`}
          onPress={() => onShift(-1)}
        />
        <Txt
          role="mono"
          size={13}
          numberOfLines={1}
          accessibilityLiveRegion="polite"
          style={{ width: 70, textAlign: 'center' }}>
          {formatTime(at)}
        </Txt>
        <StepKey
          icon="plus"
          size={32}
          disabled={disabled}
          label={`${REMINDER_STEP} minutes later`}
          onPress={() => onShift(1)}
        />
      </View>
    </View>
  );
}
