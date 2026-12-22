import { useEffect, type RefObject } from 'react';
import { Platform } from 'react-native';

/**
 * `autoFocus` that also works on the static web build.
 *
 * Web pages are pre-rendered, so an `autofocus` attribute focuses the input
 * before React hydrates and its `onFocus` never fires: the field holds the
 * caret but never shows its focus state. On web we leave the attribute off and
 * focus after hydration instead, which does fire `onFocus`. Native keeps the
 * real `autoFocus`, so the keyboard opens with the screen transition.
 *
 * Returns the value to pass as the TextInput's `autoFocus` prop.
 */
export function useAutoFocus(ref: RefObject<{ focus: () => void } | null>, enabled = false) {
  const onWeb = Platform.OS === 'web';

  useEffect(() => {
    if (onWeb && enabled) ref.current?.focus();
  }, [onWeb, enabled, ref]);

  return !onWeb && enabled;
}
