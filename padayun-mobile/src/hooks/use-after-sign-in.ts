import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

import { authClient } from '@/lib/auth';

/**
 * Navigate into the signed-in app once the session has actually arrived.
 *
 * A successful login or verify only starts the session refresh: the screens
 * under `(app)` sit behind `Stack.Protected` in the root layout, and
 * navigating to one before the guard opens does nothing. So the caller says
 * where to go, and this goes there as soon as there's a session.
 *
 * Refs, not state: the caller invokes this after an `await`, from a closure
 * that may be a render old, so the latest session has to be read from a ref.
 */
export function useAfterSignIn() {
  const { data: session } = authClient.useSession();
  const signedIn = useRef(false);
  const pending = useRef<Href | null>(null);

  useEffect(() => {
    signedIn.current = !!session;
    if (session && pending.current) {
      const to = pending.current;
      pending.current = null;
      router.replace(to);
    }
  }, [session]);

  return useCallback((to: Href) => {
    if (signedIn.current) router.replace(to);
    else pending.current = to;
  }, []);
}
