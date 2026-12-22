import { router, type Href } from 'expo-router';

/**
 * Back, but never into nothing. A screen can be the first in its stack —
 * opened by `replace` (signup → create), a deep link, or a reload — and a bare
 * `router.back()` there throws "GO_BACK was not handled by any navigator".
 * Fall back to the screen that logically sits behind this one instead.
 */
export function goBack(fallback: Href = '/') {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace(fallback);
  }
}
