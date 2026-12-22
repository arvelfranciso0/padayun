import { createStore } from './store';

export type NotificationPrefs = {
  /** The nightly study reminder. */
  reminder: boolean;
  /** Minutes after midnight, in 15-minute steps. */
  reminderAt: number;
  missed: boolean;
  adapted: boolean;
  materials: boolean;
  deadline: boolean;
  trial: boolean;
};

/**
 * Notification preferences. Static stand-in: in memory for this session. With
 * the backend, the reminder is a local notification scheduled on the phone
 * (expo-notifications) and the rest are server pushes gated by these flags.
 */
const store = createStore<NotificationPrefs>({
  reminder: true,
  reminderAt: 20 * 60,
  missed: true,
  adapted: true,
  materials: true,
  deadline: true,
  trial: true,
});

export const useNotificationPrefs = store.use;
export const updateNotificationPrefs = store.update;

export const REMINDER_STEP = 15;
const DAY = 24 * 60;

/** Moves the reminder by whole steps, wrapping past midnight. */
export const shiftReminder = (at: number, steps: number) => (((at + steps * REMINDER_STEP) % DAY) + DAY) % DAY;

/** 1200 → "8:00 PM". */
export function formatTime(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The one-line summary Account shows under "Notifications". */
export function summarise(prefs: NotificationPrefs) {
  const others = [prefs.missed, prefs.adapted, prefs.materials, prefs.deadline, prefs.trial].filter(Boolean).length;
  if (!prefs.reminder && others === 0) return 'All off';
  const reminder = prefs.reminder ? `Reminder at ${formatTime(prefs.reminderAt)}` : 'No study reminder';
  return others === 5 ? `${reminder} · all alerts on` : `${reminder} · ${others} of 5 alerts on`;
}
